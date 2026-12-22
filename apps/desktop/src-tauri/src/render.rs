//! Only the current view grants access to a visual reply. No filesystem paths cross the URI.
use std::collections::HashSet;
use std::sync::Mutex;
use tauri::Manager;

use harness_contracts::{ThreadItem, ThreadView};
use harness_core::{paths, renders, settings};
use tauri::http::{Request, Response, StatusCode, header};

const BRIDGE: &str = concat!(
    include_str!("render-bridge.js"),
    "\n",
    include_str!("preview-bridge.js")
);
const CHART: &[u8] = include_bytes!("../../node_modules/chart.js/dist/chart.umd.js");

#[derive(Default)]
struct Current {
    thread: String,
    ids: HashSet<String>,
}

#[derive(Default)]
pub struct Allowed(Mutex<Current>);

impl Allowed {
    pub(crate) fn for_thread(thread: &str) -> Self {
        Self(Mutex::new(Current {
            thread: thread.to_owned(),
            ids: HashSet::new(),
        }))
    }

    fn current(&self) -> std::sync::MutexGuard<'_, Current> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub fn allow_view(&self, view: &ThreadView) {
        let mut current = self.current();
        if current.thread != view.meta.id {
            current.ids.clear();
            current.thread.clone_from(&view.meta.id);
        }
        for item in &view.items {
            if let ThreadItem::Render { id, .. } = item {
                current.ids.insert(id.clone());
            }
        }
    }

    pub fn check_thread(&self, thread: &str) -> Result<(), String> {
        if thread.is_empty() || self.current().thread != thread {
            return Err("thread is not open".into());
        }
        Ok(())
    }

    pub fn allow(&self, thread: &str, id: &str) -> Result<(), String> {
        let mut current = self.current();
        if thread.is_empty() || current.thread != thread {
            return Err("thread is not open".into());
        }
        current.ids.insert(id.to_owned());
        Ok(())
    }

    pub fn thread_for(&self, id: &str) -> Option<String> {
        let current = self.current();
        current.ids.contains(id).then(|| current.thread.clone())
    }
}

pub(crate) fn owner(window: &tauri::WebviewWindow, id: &str) -> Result<Option<String>, String> {
    crate::viewer::access(window.app_handle(), window.label(), |_, pages| {
        Ok(pages.thread_for(id))
    })
}

#[tauri::command(async)]
pub fn render_source(
    window: tauri::WebviewWindow,
    thread: String,
    id: String,
) -> Result<String, String> {
    if owner(&window, &id)?.as_deref() != Some(&thread) {
        return Err("The visual does not belong to the open thread.".into());
    }
    let home = paths::harness_home().ok_or("Missing Harness home")?;
    renders::source(&home, &thread, &id, &settings::load()?.media)
}

fn serve(allowed: &Allowed, request: &Request<Vec<u8>>) -> Option<Response<Vec<u8>>> {
    if request.method() != "GET" {
        return None;
    }
    let uri = request.uri();
    let response = Response::builder()
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::REFERRER_POLICY, "no-referrer")
        .header(header::CACHE_CONTROL, "no-store");
    if uri.path() == "/lib/chart.js" || (uri.host() == Some("lib") && uri.path() == "/chart.js") {
        return response
            .header(header::CONTENT_TYPE, "text/javascript")
            .body(CHART.to_vec())
            .ok();
    }
    let id = uri.path().strip_prefix('/')?;
    let thread = allowed.thread_for(id)?;
    let home = paths::harness_home()?;
    let media = settings::load_from(&home.join("settings.json")).ok()?.media;
    let page = renders::page(&home, &thread, id, &media, BRIDGE).ok()?;
    response
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        .header(header::CONTENT_SECURITY_POLICY, renders::csp(&media))
        .body(page.into_bytes())
        .ok()
}

pub fn protocol<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder
        .manage(Allowed::default())
        .register_uri_scheme_protocol("render", |context, request| {
            crate::viewer::access(context.app_handle(), context.webview_label(), |_, pages| {
                Ok(serve(pages, &request))
            })
            .ok()
            .flatten()
            .unwrap_or_else(|| {
                Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .body(Vec::new())
                    .unwrap_or_default()
            })
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spec_76_scheme_keeps_other_pages_private_and_serves_chart_offline() {
        let allowed = Allowed::default();
        let request = |uri| Request::builder().uri(uri).body(Vec::new()).unwrap();
        assert!(allowed.allow("other", "private").is_err());
        assert!(serve(&allowed, &request("render://localhost/private")).is_none());
        for uri in [
            "render://lib/chart.js",
            "http://render.localhost/lib/chart.js",
        ] {
            let chart = serve(&allowed, &request(uri)).unwrap();
            assert_eq!(chart.headers()[header::CONTENT_TYPE], "text/javascript");
            assert!(!chart.body().is_empty());
        }
    }
}
