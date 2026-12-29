//! Independent result windows. Each keeps only the selection granted when it was
//! opened, including when the main window switches to a different thread.
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use harness_contracts::{ViewerContent, ViewerRequest};
use tauri::{Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::{media, render};

struct Selection {
    request: ViewerRequest,
    files: media::Allowed,
    pages: render::Allowed,
}

impl Selection {
    fn new(
        request: ViewerRequest,
        files: &media::Allowed,
        pages: &render::Allowed,
    ) -> Result<Self, String> {
        pages.check_thread(&request.thread)?;
        let view = Self {
            files: media::Allowed::default(),
            pages: render::Allowed::for_thread(&request.thread),
            request,
        };
        let grant = |path: &str| {
            let path = files.check(path)?;
            view.files.grant(path);
            Ok::<_, String>(())
        };
        match &view.request.content {
            ViewerContent::File { path } => grant(path)?,
            ViewerContent::Gallery { files, start, .. } => {
                if files.get(*start as usize).is_none() {
                    return Err("Missing picture.".into());
                }
                for file in files {
                    grant(&file.path)?;
                }
            }
            ViewerContent::Page { id } => {
                let thread = &view.request.thread;
                if pages.thread_for(id).as_ref() != Some(thread) {
                    return Err("Page is not in this thread.".into());
                }
                view.pages.allow(thread, id)?;
            }
            ViewerContent::Diagram { .. } => {}
        }
        Ok(view)
    }
}

#[derive(Default)]
pub struct Viewers(Mutex<HashMap<String, Arc<Selection>>>);

impl Viewers {
    fn entries(&self) -> std::sync::MutexGuard<'_, HashMap<String, Arc<Selection>>> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn closed(&self, label: &str) {
        self.entries().remove(label);
    }

    fn get(&self, label: &str) -> Result<Arc<Selection>, String> {
        self.entries()
            .get(label)
            .cloned()
            .ok_or_else(|| "Viewer is closed.".into())
    }
}

/// The label comes from Tauri, never from a URL or IPC payload.
pub fn access<R: Runtime, T>(
    app: &tauri::AppHandle<R>,
    label: &str,
    read: impl FnOnce(&media::Allowed, &render::Allowed) -> Result<T, String>,
) -> Result<T, String> {
    if label == "main" {
        return read(
            &app.state::<media::Allowed>(),
            &app.state::<render::Allowed>(),
        );
    }
    if label == crate::audience::LABEL {
        let played = app.state::<media::Allowed>().only_played();
        return read(&played, &render::Allowed::default());
    }
    let view = app.state::<Viewers>().get(label)?;
    read(&view.files, &view.pages)
}

#[tauri::command]
pub fn viewer_content(window: WebviewWindow) -> Result<ViewerRequest, String> {
    Ok(window
        .state::<Viewers>()
        .get(window.label())?
        .request
        .clone())
}

// Building a WebView2 window in a synchronous command can deadlock the event loop.
#[tauri::command]
pub async fn open_viewer(window: WebviewWindow, request: ViewerRequest) -> Result<(), String> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    if window.label() != "main" && !matches!(request.content, ViewerContent::Diagram { .. }) {
        return Err("Only embedded diagrams can open from another viewer.".into());
    }
    let title: String = request
        .title
        .chars()
        .filter(|ch| !ch.is_control())
        .take(140)
        .collect();
    let view = access(window.app_handle(), window.label(), |files, pages| {
        Selection::new(request, files, pages)
    })?;
    let label = format!("viewer-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let registry = window.state::<Viewers>();
    registry.entries().insert(label.clone(), Arc::new(view));
    // Always load the trusted app shell. Documents only enter its sandboxed iframe.
    let result = WebviewWindowBuilder::new(window.app_handle(), &label, WebviewUrl::default())
        .title(format!("{title} — Squad"))
        .inner_size(1024., 740.)
        .min_inner_size(340., 240.)
        .resizable(true)
        .decorations(true)
        .disable_drag_drop_handler()
        .build();
    if let Err(error) = result {
        registry.closed(&label);
        return Err(error.to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn viewer_annotation(
    window: WebviewWindow,
    file: harness_contracts::MediaFile,
    note: String,
) -> Result<(), String> {
    use tauri::Emitter;
    let selection = window.state::<Viewers>().get(window.label())?;
    let home = harness_core::paths::harness_home().ok_or("Missing Squad home.")?;
    if !harness_core::media::is_saved(&home, &file) {
        return Err("Missing saved annotation.".into());
    }
    let annotation = harness_contracts::ViewerAnnotation {
        thread: selection.request.thread.clone(),
        file,
        note,
    };
    window
        .emit_to("main", "viewer-annotation", annotation)
        .map_err(|e| e.to_string())
}

// The child shell displays a selection. It has no thread, agent or settings controls.
fn allowed(label: &str, command: &str) -> bool {
    match label {
        "main" => !crate::audience::allowed(command),
        crate::audience::LABEL => crate::audience::allowed(command),
        _ => matches!(
            command,
            "viewer_content"
                | "open_viewer"
                | "theme_override"
                | "preview_html"
                | "reveal_media"
                | "save_attachment"
                | "viewer_annotation"
        ),
    }
}

pub fn restrict<R: Runtime>(
    handler: impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    move |invoke| {
        if !allowed(invoke.message.webview().label(), invoke.message.command()) {
            invoke.resolver.reject("Unavailable in this viewer.");
            return true;
        }
        handler(invoke)
    }
}

pub fn cleanup<R: Runtime>(window: &tauri::Window<R>, event: &tauri::WindowEvent) {
    if !matches!(event, tauri::WindowEvent::Destroyed) {
        return;
    }
    let viewers = window.state::<Viewers>();
    if window.label() == "main" {
        // Closing the shell for real must still release the process and allow updates.
        let labels: Vec<_> = viewers.entries().drain().map(|(label, _)| label).collect();
        for label in labels {
            if let Some(viewer) = window.get_webview_window(&label) {
                let _ = viewer.destroy();
            }
        }
    } else {
        viewers.closed(window.label());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request(content: ViewerContent) -> ViewerRequest {
        ViewerRequest {
            thread: "a".into(),
            title: "Test".into(),
            table_rows: 50,
            content,
        }
    }

    #[test]
    fn each_window_only_gets_its_own_commands() {
        assert!(allowed("main", "send_message") && allowed("main", "tell_audience"));
        assert!(!allowed("main", "audience_say"));
        assert!(allowed("viewer-1", "viewer_content"));
        assert!(!allowed("viewer-1", "send_message") && !allowed("viewer-1", "audience_follow"));
        assert!(!allowed("viewer-1", "tell_audience") && !allowed("viewer-1", "open_audience"));
        assert!(allowed("audience", "audience_follow"));
        assert!(!allowed("audience", "viewer_content") && !allowed("audience", "tell_audience"));
    }

    #[test]
    fn a_viewer_only_keeps_its_own_selection_until_destroyed() {
        let pages = render::Allowed::for_thread("a");
        pages.allow("a", "plot").unwrap();
        let files = media::Allowed::default();
        files.grant("one.pdf".into());
        files.grant("other.pdf".into());
        let file = |path: &str| request(ViewerContent::File { path: path.into() });
        let page = |id: &str| request(ViewerContent::Page { id: id.into() });
        assert!(Selection::new(file("secret.pdf"), &files, &pages).is_err());
        assert!(Selection::new(page("missing"), &files, &pages).is_err());
        let mut wrong = page("plot");
        let home = tempfile::tempdir().unwrap();
        let other = harness_core::ledger::ThreadStore::new(home.path())
            .create("other", "fake", None)
            .unwrap();
        wrong.thread = other.meta().id.clone();
        pages.allow_view(&harness_core::view::thread_view(
            other.meta().clone(),
            &[],
            Default::default(),
            false,
        ));
        assert_eq!(
            Selection::new(wrong, &files, &pages).err().as_deref(),
            Some("Page is not in this thread.")
        );
        let view = Selection::new(file("one.pdf"), &files, &pages).unwrap();
        let plot = Selection::new(page("plot"), &files, &pages).unwrap();
        drop((files, pages));
        assert!(view.files.check("one.pdf").is_ok());
        assert!(view.files.check("other.pdf").is_err());
        assert_eq!(view.pages.thread_for("plot"), None);
        assert!(plot.files.check("one.pdf").is_err());
        assert_eq!(plot.pages.thread_for("plot").as_deref(), Some("a"));
        let registry = Viewers::default();
        registry.entries().insert("viewer-1".into(), Arc::new(view));
        assert!(registry.get("viewer-1").is_ok());
        registry.closed("viewer-1");
        assert!(registry.get("viewer-1").is_err());
    }
}
