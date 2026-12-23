//! Phone access: Harness as a web app on the user's own devices, with this computer as the server.
mod host;
mod push;
mod server;
mod store;
mod tailscale;
mod webpush;

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use harness_contracts::{PairingCode, PushMessage, RemoteStatus};
use tauri::{AppHandle, Emitter, Manager, State};

use self::store::Store;
use self::tailscale::Problem;

pub const CHANGED: &str = "remote-changed";
const RETRY: Duration = Duration::from_secs(10);

/// Dropping it lets the computer sleep again. Windows ties the request to a thread.
struct Awake {
    _stop: std::sync::mpsc::Sender<()>,
}

#[derive(Default)]
struct Live {
    address: Option<String>,
    problem: Option<Problem>,
    /// Serves and publishes; ending it ends both.
    task: Option<tauri::async_runtime::JoinHandle<()>>,
    awake: Option<Awake>,
    warnings: Vec<String>,
}

pub struct Remote {
    store: Arc<Store>,
    host: Arc<host::App>,
    push: Arc<push::Push>,
    live: Mutex<Live>,
    /// One switch at a time, so on and off cannot interleave.
    switching: tokio::sync::Mutex<()>,
}

impl Remote {
    fn live(&self) -> MutexGuard<'_, Live> {
        self.live.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn status(&self) -> RemoteStatus {
        let live = self.live();
        RemoteStatus {
            enabled: self.store.enabled(),
            address: live.address.clone(),
            problem: live.problem.as_ref().map(|problem| problem.text.clone()),
            help: live
                .problem
                .as_ref()
                .and_then(|problem| problem.help.clone()),
            warnings: live.warnings.clone(),
            devices: self.store.devices(),
        }
    }

    fn show(&self, app: &AppHandle, result: Result<String, Problem>) {
        {
            let mut live = self.live();
            let (address, problem) = match result {
                Ok(address) => (Some(address), None),
                Err(problem) => (None, Some(problem)),
            };
            if live.address == address && live.problem == problem {
                return;
            }
            live.address = address;
            live.problem = problem;
        }
        let _ = app.emit(CHANGED, ());
    }

    fn start(self: &Arc<Self>, app: &AppHandle) {
        let remote = Arc::clone(self);
        let app = app.clone();
        let task = tauri::async_runtime::spawn(async move {
            let port = remote.store.port();
            let listener = loop {
                match tokio::net::TcpListener::bind(("127.0.0.1", port)).await {
                    Ok(listener) => break listener,
                    Err(error) => {
                        let text = format!("Port {port} on this computer is not free: {error}");
                        remote.show(&app, Err(Problem::new(text, None)));
                    }
                }
                tokio::time::sleep(RETRY).await;
            };
            let router = server::router(server::Server {
                store: Arc::clone(&remote.store),
                host: remote.host.clone(),
                push: Arc::clone(&remote.push),
            });
            // Tailscale may start after Harness, or be set up while the user reads the page.
            let publishing = async {
                loop {
                    let result = match remote.store.own_address() {
                        Some(address) => Ok(address),
                        None => tailscale::publish(port).await,
                    };
                    let done = result.is_ok();
                    remote.show(&app, result);
                    if done {
                        break;
                    }
                    tokio::time::sleep(RETRY).await;
                }
            };
            let (served, ()) = tokio::join!(axum::serve(listener, router), publishing);
            if let Err(error) = served {
                harness_core::log::note(format!("phone access stopped: {error}"));
            }
        });
        let awake = stay_awake();
        let mut live = self.live();
        live.task = Some(task);
        live.warnings.clear();
        match awake {
            Ok(awake) => live.awake = Some(awake),
            Err(error) => live
                .warnings
                .push(format!("This computer may go to sleep by itself. {error}")),
        }
    }

    /// Also run at each start, so a moved or removed entry comes back.
    fn start_with_windows(&self, on: bool) {
        if let Err(error) = start_with_windows(on) {
            if on {
                let text = format!("Harness will not start when you sign in to Windows. {error}");
                self.live().warnings.push(text);
            } else {
                // The entry may already be gone, which is what was asked for.
                harness_core::log::note(format!("Windows startup entry: {error}"));
            }
        }
    }

    async fn stop(&self) -> Result<(), String> {
        let live = std::mem::take(&mut *self.live());
        if let Some(task) = live.task {
            task.abort();
        }
        if self.store.own_address().is_none() {
            let port = self.store.port();
            tailscale::withdraw(port).await.map_err(|error| {
                format!(
                    "Phone access is off, but its address may remain in Tailscale. To remove it, \
                     run \"tailscale serve --https={port} off\" in a terminal. {error}"
                )
            })?;
        }
        Ok(())
    }
}

#[cfg(windows)]
fn stay_awake() -> Result<Awake, String> {
    let (stop, stopped) = std::sync::mpsc::channel::<()>();
    let (tell, told) = std::sync::mpsc::channel();
    std::thread::Builder::new()
        .name("stay-awake".into())
        .spawn(
            move || match keepawake::Builder::default().idle(true).create() {
                Ok(_awake) => {
                    let _ = tell.send(Ok(()));
                    let _ = stopped.recv();
                }
                Err(error) => {
                    let _ = tell.send(Err(error.to_string()));
                }
            },
        )
        .map_err(|error| error.to_string())?;
    told.recv().map_err(|error| error.to_string())??;
    Ok(Awake { _stop: stop })
}

#[cfg(not(windows))]
fn stay_awake() -> Result<Awake, String> {
    Err("Harness keeps only Windows awake.".into())
}

/// Another `HARNESS_HOME` is a test profile, which leaves the user's own startup alone.
#[cfg(windows)]
fn start_with_windows(on: bool) -> Result<(), String> {
    const KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
    if std::env::var_os("HARNESS_HOME").is_some() {
        return Ok(());
    }
    let program = std::env::current_exe().map_err(|error| error.to_string())?;
    let quoted = format!("\"{}\"", program.display());
    let mut command = std::process::Command::new("reg.exe");
    harness_acp::no_window(&mut command);
    if on {
        command.args([
            "add", KEY, "/v", "Harness", "/t", "REG_SZ", "/f", "/d", &quoted,
        ]);
    } else {
        command.args(["delete", KEY, "/v", "Harness", "/f"]);
    }
    let output = command.output().map_err(|error| error.to_string())?;
    if output.status.success() {
        return Ok(());
    }
    Err(String::from_utf8_lossy(&output.stderr).trim().to_owned())
}

#[cfg(not(windows))]
fn start_with_windows(_on: bool) -> Result<(), String> {
    Ok(())
}
pub fn install(app: &tauri::App) {
    let Some(home) = harness_core::paths::harness_home() else {
        return;
    };
    let (store, problem) = Store::open(home.join("remote.json"));
    if let Some(problem) = problem {
        app.state::<crate::health::Health>().report(problem);
    }
    let handle = app.handle();
    let store = Arc::new(store);
    let remote = Arc::new(Remote {
        push: push::Push::new(Arc::clone(&store)),
        store,
        host: host::App::new(handle.clone()),
        live: Mutex::default(),
        switching: tokio::sync::Mutex::default(),
    });
    if remote.store.enabled() {
        remote.start(handle);
        let remote = Arc::clone(&remote);
        tauri::async_runtime::spawn_blocking(move || remote.start_with_windows(true));
    }
    app.manage(remote);
}

/// Whether any phone wants notifications.
pub fn notifies(app: &AppHandle) -> bool {
    app.try_state::<Arc<Remote>>()
        .is_some_and(|remote| !remote.store.subscribed().is_empty())
}

/// Tells the phones that want to know. It returns at once, and a failure only reaches the log.
pub fn notify(app: &AppHandle, message: PushMessage) {
    if let Some(remote) = app.try_state::<Arc<Remote>>() {
        remote.push.send(message);
    }
}

/// A closed window must not end Harness while a phone may need it.
#[cfg(windows)]
pub fn keeps_open(app: &AppHandle) -> bool {
    app.try_state::<Arc<Remote>>()
        .is_some_and(|remote| remote.store.enabled())
}

#[tauri::command]
pub fn remote_status(remote: State<'_, Arc<Remote>>) -> RemoteStatus {
    remote.status()
}

#[tauri::command]
pub async fn remote_enable(
    app: AppHandle,
    remote: State<'_, Arc<Remote>>,
    enabled: bool,
) -> Result<RemoteStatus, String> {
    let _switching = remote.switching.lock().await;
    if remote.store.enabled() != enabled {
        remote.store.set_enabled(enabled)?;
        let stopped = if enabled {
            remote.start(&app);
            Ok(())
        } else {
            remote.stop().await
        };
        let owner = Arc::clone(&remote);
        let _ =
            tauri::async_runtime::spawn_blocking(move || owner.start_with_windows(enabled)).await;
        if stopped.is_err() {
            let _ = app.emit(CHANGED, ());
        }
        stopped?;
    }
    Ok(remote.status())
}

#[tauri::command]
pub fn remote_pair(remote: State<'_, Arc<Remote>>) -> Result<PairingCode, String> {
    let address = remote
        .status()
        .address
        .ok_or("Phone access has no address yet.")?;
    let (code, expires_at) = remote.store.new_code(store::now())?;
    let url = format!("{address}/?pair={code}");
    let qr = qrcode::QrCode::new(&url)
        .map_err(|error| error.to_string())?
        .render::<qrcode::render::svg::Color>()
        .min_dimensions(240, 240)
        .build();
    Ok(PairingCode {
        url,
        qr,
        expires_at,
    })
}

#[tauri::command]
pub fn remote_forget(remote: State<'_, Arc<Remote>>, id: String) -> Result<RemoteStatus, String> {
    remote.store.forget(&id)?;
    Ok(remote.status())
}
