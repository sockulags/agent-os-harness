//! Background updates. The app downloads a newer signed release while it is open and installs it
//! only when it exits, so nothing running is ever interrupted by an update.

use std::sync::Mutex;
use std::time::Duration;

use harness_contracts::UpdateSettings;
use tauri::{AppHandle, Emitter, Manager, Runtime, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

/// The release key is built in at compile time; a build without one never updates.
pub const PUBLIC_KEY: Option<&str> = option_env!("HARNESS_UPDATER_PUBKEY");

#[derive(Default)]
pub struct Pending {
    ready: Mutex<Option<(Update, Vec<u8>)>>,
    checking: tokio::sync::Mutex<()>,
}

/// Spec 70: carries the version of an update that is downloaded and waits for a restart.
pub const READY: &str = "update-ready";

/// Spec 70: the downloaded update's version, if one waits.
#[tauri::command]
pub fn update_ready(pending: tauri::State<'_, Pending>) -> Option<String> {
    pending
        .ready
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .as_ref()
        .map(|(update, _)| update.version.clone())
}

/// What the waiting update changes, as Markdown from its release. Only the installer is signed,
/// so this is text to show and nothing more.
#[tauri::command]
pub fn update_notes(pending: tauri::State<'_, Pending>) -> Option<String> {
    pending
        .ready
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .as_ref()
        .and_then(|(update, _)| update.body.clone())
        .filter(|notes| !notes.trim().is_empty())
}

/// Spec 70: installs the waiting update now; on Windows the installer takes over and starts
/// the new version.
#[tauri::command]
pub async fn restart_to_update(app: AppHandle) -> Result<(), String> {
    let threads = app.try_state::<std::sync::Arc<crate::threads::Threads>>();
    let _guard = match &threads {
        Some(threads) => Some(threads.idle_for_update().await?),
        None => None,
    };
    if update_ready(app.state()).is_none() {
        return Err("No update is ready. Check for updates again.".into());
    }
    install(&app)?;
    app.restart()
}

fn updater<R: Runtime>(
    app: &AppHandle<R>,
    settings: &UpdateSettings,
) -> Result<Option<tauri_plugin_updater::Updater>, String> {
    let Some(key) = PUBLIC_KEY.map(str::trim).filter(|key| !key.is_empty()) else {
        return Ok(None);
    };
    let Some(endpoint) = settings.endpoint.as_deref().filter(|url| !url.is_empty()) else {
        return Ok(None);
    };
    let url = Url::parse(endpoint).map_err(|error| format!("updates.endpoint: {error}"))?;
    app.updater_builder()
        .pubkey(key)
        .endpoints(vec![url])
        .and_then(|builder| builder.build())
        .map(Some)
        .map_err(|error| error.to_string())
}

/// Checks and downloads; the signature is verified as part of the download.
async fn fetch<R: Runtime>(
    app: &AppHandle<R>,
    settings: &UpdateSettings,
) -> Result<Option<(Update, Vec<u8>)>, String> {
    let Some(updater) = updater(app, settings)? else {
        return Ok(None);
    };
    let Some(update) = updater.check().await.map_err(|error| error.to_string())? else {
        return Ok(None);
    };
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|error| format!("update {} refused: {error}", update.version))?;
    Ok(Some((update, bytes)))
}

#[tauri::command]
pub async fn check_for_updates(app: AppHandle) -> Result<Option<String>, String> {
    let settings = app.state::<UpdateSettings>();
    if PUBLIC_KEY.is_none_or(|key| key.trim().is_empty())
        || settings.endpoint.as_deref().is_none_or(str::is_empty)
    {
        return Err("Updates are unavailable for this build or configuration.".into());
    }
    check(&app, &settings).await
}

async fn check<R: Runtime>(
    app: &AppHandle<R>,
    settings: &UpdateSettings,
) -> Result<Option<String>, String> {
    let pending = app.state::<Pending>();
    // A manual check and the startup timer may fire together.
    let _guard = pending.checking.lock().await;
    if let Some(version) = update_ready(app.state()) {
        return Ok(Some(version));
    }
    let Some(found) = fetch(app, settings).await? else {
        return Ok(None);
    };
    let version = found.0.version.clone();
    *pending
        .ready
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(found);
    let _ = app.emit(READY, version.clone());
    Ok(Some(version))
}

/// Waits `checkDelaySeconds`, then downloads a newer release and keeps it for exit. An app that
/// stays open looks again every `checkEveryHours`.
pub fn start_background<R: Runtime>(app: &AppHandle<R>, settings: UpdateSettings) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(settings.check_delay_seconds)).await;
        loop {
            if let Err(error) = check(&app, &settings).await {
                harness_core::log::note(format!("update check failed: {error}"));
            }
            if settings.check_every_hours == 0 || update_ready(app.state()).is_some() {
                break;
            }
            tokio::time::sleep(Duration::from_secs(
                settings.check_every_hours.saturating_mul(3600),
            ))
            .await;
        }
    });
}

/// Installs a downloaded update. On Windows the installer takes over and this process ends.
pub fn install_pending<R: Runtime>(app: &AppHandle<R>) {
    if let Err(error) = install(app) {
        harness_core::log::note(&error);
    }
}

fn install<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let Some(pending) = app.try_state::<Pending>() else {
        return Ok(());
    };
    let found = pending
        .ready
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .take();
    if let Some((update, bytes)) = found
        && let Err(error) = update.install(&bytes)
    {
        let error = format!("Could not install update {}: {error}", update.version);
        *pending
            .ready
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some((update, bytes));
        return Err(error);
    }
    Ok(())
}

/// `--update-now`: check, download and install at once, without a window.
pub fn update_now<R: Runtime>(app: &AppHandle<R>, settings: UpdateSettings) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let code = match fetch(&app, &settings).await {
            Ok(Some((update, bytes))) => match update.install(bytes) {
                Ok(()) => 0,
                Err(error) => {
                    harness_core::log::note(format!(
                        "installing update {} failed: {error}",
                        update.version
                    ));
                    1
                }
            },
            Ok(None) => {
                harness_core::log::note("no update");
                3
            }
            Err(error) => {
                harness_core::log::note(&error);
                1
            }
        };
        app.exit(code);
    });
}
