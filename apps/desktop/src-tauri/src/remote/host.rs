//! Answers the phone with the app's own commands, files and events.
use std::sync::Arc;

use axum::extract::Request;
use axum::http::HeaderMap;
use axum::response::Response;
use futures_util::future::{BoxFuture, FutureExt};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponse, InvokeResponseBody};
use tauri::webview::InvokeRequest;
use tauri::{AppHandle, Emitter, Listener, Manager};
use tokio::sync::{broadcast, oneshot};

use super::server::{Answer, Host, Input, Notice};

/// The app events a phone follows. The others concern the computer's own windows.
const EVENTS: &[&str] = &[
    crate::threads::CHANGED,
    crate::updates::READY,
    crate::threads::LIVE,
    "provider-versions-changed",
    "automations-changed",
    crate::projects::CHANGED,
    crate::threads::PROBE_PROGRESS,
];

pub struct App {
    handle: AppHandle,
    notices: broadcast::Sender<Notice>,
}

impl App {
    pub fn new(handle: AppHandle) -> Arc<Self> {
        let (notices, _) = broadcast::channel(256);
        for &name in EVENTS {
            let sender = notices.clone();
            handle.listen_any(name, move |event| {
                let _ = sender.send((name, event.payload().to_owned()));
            });
        }
        Arc::new(Self { handle, notices })
    }
}

/// Runs a command the way the main window would, so a phone gets the same checks and answers.
fn invoke(
    handle: &AppHandle,
    command: String,
    input: Input,
) -> Result<oneshot::Receiver<InvokeResponse>, String> {
    let window = handle
        .get_webview_window("main")
        .ok_or("Harness is closing.")?;
    let mut headers = HeaderMap::new();
    let body = match input {
        Input::Json(value) => InvokeBody::Json(value),
        Input::File { name, bytes } => {
            headers.insert("name", name);
            InvokeBody::Raw(bytes)
        }
    };
    let request = InvokeRequest {
        cmd: command,
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: window.url().map_err(|error| error.to_string())?,
        body,
        headers,
        invoke_key: handle.invoke_key().to_owned(),
    };
    let (sender, receiver) = oneshot::channel();
    window.on_message(
        request,
        Box::new(move |_, _, response, _, _| {
            let _ = sender.send(response);
        }),
    );
    Ok(receiver)
}

impl Host for App {
    fn version(&self) -> String {
        self.handle.package_info().version.to_string()
    }

    fn asset(&self, path: &str) -> Option<(String, Vec<u8>)> {
        let asset = self.handle.asset_resolver().get(path.to_owned())?;
        // An unknown path falls back to the page, which would hide a missing file.
        if asset.mime_type == "text/html" && !path.ends_with(".html") {
            return None;
        }
        Some((asset.mime_type, asset.bytes))
    }

    fn call(&self, command: String, input: Input) -> BoxFuture<'static, Answer> {
        let handle = self.handle.clone();
        async move {
            // Some commands wait on locks, which an async worker thread may not do.
            let sent = tokio::task::spawn_blocking(move || invoke(&handle, command, input))
                .await
                .map_err(|error| serde_json::json!(error.to_string()))??;
            match sent.await {
                Ok(InvokeResponse::Ok(InvokeResponseBody::Json(json))) => Ok(json),
                Ok(InvokeResponse::Ok(InvokeResponseBody::Raw(_))) => {
                    Err("The phone cannot read this answer.".into())
                }
                Ok(InvokeResponse::Err(error)) => Err(error.0),
                Err(_) => Err("Harness gave no answer.".into()),
            }
        }
        .boxed()
    }

    fn media(&self, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
        crate::media::serve(&self.handle.state::<crate::media::Allowed>(), request)
    }

    fn page(&self, request: &Request<Vec<u8>>) -> Option<Response<Vec<u8>>> {
        crate::render::serve(&self.handle.state::<crate::render::Allowed>(), request)
    }

    fn notices(&self) -> broadcast::Receiver<Notice> {
        self.notices.subscribe()
    }

    fn paired(&self) {
        let _ = self.handle.emit(super::CHANGED, ());
    }
}
