//! Only the current view grants access to a visual reply. No filesystem paths cross the URI.
use std::collections::HashSet;
use std::sync::Mutex;

use harness_contracts::{ThreadItem, ThreadView};
use harness_core::{paths, renders, settings};
use tauri::http::{Request, Response, StatusCode, header};

// The view script registers first: it must drop its window styles before the bridge measures.
const BRIDGE: &str = concat!(
    include_str!("render-view.js"),
    "\n",
    include_str!("render-snapshot.js"),
    "\n",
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
pub struct Allowed(Mutex<Vec<Current>>);

impl Allowed {
    pub(crate) fn for_thread(thread: &str) -> Self {
        Self(Mutex::new(vec![Current {
            thread: thread.to_owned(),
            ids: HashSet::new(),
        }]))
    }

    fn current(&self) -> std::sync::MutexGuard<'_, Vec<Current>> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub fn allow_view(&self, view: &ThreadView) {
        let mut open = self.current();
        let known = open.iter().position(|row| row.thread == view.meta.id);
        let mut current = known.map(|index| open.remove(index)).unwrap_or_default();
        current.thread.clone_from(&view.meta.id);
        for item in &view.items {
            if let ThreadItem::Render { id, .. } = item {
                current.ids.insert(id.clone());
            }
        }
        open.insert(0, current);
        open.truncate(crate::media::OPEN_THREADS);
    }

    pub fn check_thread(&self, thread: &str) -> Result<(), String> {
        if thread.is_empty() || !self.current().iter().any(|row| row.thread == thread) {
            return Err("thread is not open".into());
        }
        Ok(())
    }

    pub fn allow(&self, thread: &str, id: &str) -> Result<(), String> {
        let mut open = self.current();
        let current = open
            .iter_mut()
            .find(|row| !thread.is_empty() && row.thread == thread)
            .ok_or("thread is not open")?;
        current.ids.insert(id.to_owned());
        Ok(())
    }

    pub fn thread_for(&self, id: &str) -> Option<String> {
        let open = self.current();
        let current = open.iter().find(|row| row.ids.contains(id))?;
        Some(current.thread.clone())
    }
}

pub(crate) fn serve(allowed: &Allowed, request: &Request<Vec<u8>>) -> Option<Response<Vec<u8>>> {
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
