//! The microphone: a speech engine that whatever listens in the window shares.
use std::io::Write;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use harness_contracts::{LargeSpeech, LargeSpeechStep, SpeechEvent};
use harness_core::speech::Speech;
use harness_core::speech::install::{self, PACKAGE, PACKAGE_LIMIT, Shared};
use tauri::State;
use tauri::ipc::Channel;

#[tauri::command]
pub fn speech_available() -> bool {
    harness_core::speech::program().is_some()
}

#[tauri::command]
pub fn large_speech() -> LargeSpeech {
    install::large()
}

/// Held while KB-Whisper large is being installed.
#[derive(Default)]
pub struct Installing(tokio::sync::Mutex<()>);

/// Fetches the engine unless it is there, and then lets the engine fetch its model.
#[tauri::command]
pub async fn install_large_speech(
    speech: State<'_, Speech>,
    installing: State<'_, Installing>,
    on_step: Channel<LargeSpeechStep>,
) -> Result<(), String> {
    let _one = installing
        .0
        .try_lock()
        .map_err(|_| "KB-Whisper large is already being installed.")?;
    match install::large() {
        LargeSpeech::Installed => return Ok(()),
        LargeSpeech::Unsupported => {
            return Err("KB-Whisper large needs an Nvidia graphics card and its driver.".into());
        }
        LargeSpeech::Missing => {}
    }
    let shared = Shared::open().ok_or("There is no folder for the speech engine.")?;
    let tell = |step| {
        // The settings may be closed. The installation goes on.
        let _ = on_step.send(step);
    };
    if !shared.has_engine() {
        let archive = shared.archive().map_err(|error| error.to_string())?;
        let installed = fetch_engine(&archive, &tell).await;
        let result = match installed {
            Ok(checksum) => {
                tell(LargeSpeechStep::Unpacking);
                let from = archive.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    Shared::open().map_or(Ok(()), |shared| shared.install(&from, &checksum))
                })
                .await
                .map_err(|error| error.to_string())
                .flatten()
            }
            Err(error) => Err(error),
        };
        let _ = std::fs::remove_file(&archive);
        result?;
        speech.renew().await;
    }
    fetch_model(&speech, &shared, &tell).await
}

/// The package goes to a file, since it is too large for memory. Returns its checksum file.
async fn fetch_engine(archive: &Path, tell: &impl Fn(LargeSpeechStep)) -> Result<String, String> {
    let offline =
        |_| "Could not download the engine. Check your internet connection and try again.";
    let full = |error: std::io::Error| format!("The engine could not be saved: {error}");
    let client = crate::dictation::client().map_err(offline)?;
    let get = async |url: &str| client.get(url).send().await?.error_for_status();
    let mut response = get(PACKAGE).await.map_err(offline)?;
    let size = response.content_length().unwrap_or(PACKAGE_LIMIT);
    let mut file = std::fs::File::create(archive).map_err(full)?;
    let (mut bytes, mut told) = (0, None);
    while let Some(chunk) = response.chunk().await.map_err(offline)? {
        bytes += chunk.len() as u64;
        if bytes > PACKAGE_LIMIT {
            return Err("The engine is larger than it should be.".into());
        }
        file.write_all(&chunk).map_err(full)?;
        let percent = install::percent(bytes, size);
        if told.replace(percent) != Some(percent) {
            tell(LargeSpeechStep::Engine { percent });
        }
    }
    let checksum = get(&format!("{PACKAGE}.sha256")).await.map_err(offline)?;
    Ok(checksum.text().await.map_err(offline)?)
}

/// The engine downloads the model as it starts. No microphone is on meanwhile.
async fn fetch_model(
    speech: &Speech,
    shared: &Shared,
    tell: &impl Fn(LargeSpeechStep),
) -> Result<(), String> {
    let (send, mut events) = tokio::sync::mpsc::unbounded_channel();
    let report = Arc::new(move |event| {
        let _ = send.send(event);
    });
    speech.start("sv", &[], report).await?;
    loop {
        tell(LargeSpeechStep::Model {
            percent: shared.model_percent(),
        });
        match tokio::time::timeout(Duration::from_secs(1), events.recv()).await {
            Ok(Some(SpeechEvent::Ready)) => break,
            Ok(Some(SpeechEvent::Failed { message })) => return Err(message),
            // Someone turned on a microphone that shares the engine. It loads the same model.
            Ok(Some(SpeechEvent::Stopped) | None) => return Ok(()),
            Ok(Some(_)) | Err(_) => {}
        }
    }
    speech.stop().await;
    if install::large() == LargeSpeech::Installed {
        Ok(())
    } else {
        Err(
            "The model could not be downloaded. Check your internet connection and try again."
                .into(),
        )
    }
}

#[tauri::command]
pub async fn listen_start(
    speech: State<'_, Speech>,
    language: String,
    words: Vec<String>,
    on_event: Channel<SpeechEvent>,
) -> Result<(), String> {
    let report = Arc::new(move |event| {
        // A page that is gone has nobody to tell.
        let _ = on_event.send(event);
    });
    speech.start(&language, &words, report).await
}

/// The samples come as the raw body.
#[tauri::command]
pub async fn listen_audio(
    speech: State<'_, Speech>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(pcm) = request.body() else {
        return Err("The sound came without its samples.".into());
    };
    speech.audio(pcm).await
}

#[tauri::command]
pub async fn listen_stop(speech: State<'_, Speech>) -> Result<(), String> {
    speech.stop().await;
    Ok(())
}
