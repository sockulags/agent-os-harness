//! Spec 68: the files a thread shows. The webview loads them through the `media` protocol, which
//! serves only files the thread view named or the user attached, never any other path.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use harness_contracts::{MediaFile, ThreadItem, ThreadView};
use tauri::http::{Request, Response, StatusCode, header};
use tauri::{Manager, State};

use crate::threads::Threads;

pub(crate) mod review;

pub const SCHEME: &str = "media";
/// How many threads keep their files and pages reachable at once.
pub(crate) const OPEN_THREADS: usize = 4;

/// The paths the webview may load or open.
#[derive(Default)]
pub struct Allowed {
    review: Mutex<review::Review>,
    proof: Mutex<(String, HashSet<PathBuf>)>,
    shown: Mutex<HashSet<PathBuf>>,
    /// The files of the threads read last, newest first. The computer and a phone may each
    /// have a thread open.
    views: Mutex<Vec<(String, HashSet<PathBuf>)>>,
    attached: Mutex<HashSet<PathBuf>>,
}

impl Allowed {
    fn paths(&self) -> std::sync::MutexGuard<'_, HashSet<PathBuf>> {
        self.shown
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub(crate) fn allow_proof<'a>(&self, id: &str, files: impl Iterator<Item = &'a MediaFile>) {
        let mut current = self
            .proof
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let paths = files.map(|file| PathBuf::from(&file.path)).collect();
        self.review_proof(id, &paths);
        if current.0 == id {
            current.1 = paths;
        }
    }

    fn playable(&self, path: &str) -> Result<PathBuf, String> {
        self.check(path).or_else(|error| {
            let path = PathBuf::from(path);
            let current = self
                .proof
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if current.1.contains(&path) && path.canonicalize().ok().as_ref() == Some(&path) {
                return Ok(path);
            }
            self.review_playable(&path).ok_or(error)
        })
    }

    pub fn allow_view(&self, view: &ThreadView) {
        {
            let mut current = self
                .proof
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if current.0 != view.meta.id {
                current.0.clone_from(&view.meta.id);
                current.1.clear();
            }
        }
        let mut paths = HashSet::new();
        let mut stack: Vec<&ThreadItem> = view.items.iter().collect();
        for worker in &view.workers {
            stack.extend(worker.items.iter());
        }
        while let Some(item) = stack.pop() {
            match item {
                ThreadItem::User { attachments, .. } => {
                    paths.extend(attachments.iter().map(|file| PathBuf::from(&file.path)));
                }
                ThreadItem::Agent { media, .. } => {
                    for group in media {
                        paths.extend(group.files.iter().map(|file| PathBuf::from(&file.path)));
                    }
                }
                ThreadItem::Turn { items, .. } => stack.extend(items.iter()),
                ThreadItem::Activity { steps, .. } => stack.extend(steps.iter()),
                _ => {}
            }
        }
        let mut views = self.views();
        views.retain(|(id, _)| *id != view.meta.id);
        views.insert(0, (view.meta.id.clone(), paths));
        views.truncate(OPEN_THREADS);
    }

    fn views(&self) -> std::sync::MutexGuard<'_, Vec<(String, HashSet<PathBuf>)>> {
        self.views
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn allow(&self, file: &MediaFile) {
        self.attached
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert(PathBuf::from(&file.path));
    }

    pub(crate) fn grant(&self, path: PathBuf) {
        self.paths().insert(path);
    }

    pub(crate) fn check(&self, path: &str) -> Result<PathBuf, String> {
        let path = PathBuf::from(path);
        if self.paths().contains(&path)
            || self.views().iter().any(|(_, paths)| paths.contains(&path))
            || self
                .attached
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .contains(&path)
        {
            Ok(path)
        } else {
            Err(format!("{} is not shown in the thread", path.display()))
        }
    }
}

/// `%43%3A%5Ca.png` reads as `C:\a.png`.
fn percent_decode(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let hex = std::str::from_utf8(bytes.get(index + 1..index + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// `bytes=10-` or `bytes=10-19` as a start and an inclusive end within `length`.
fn range(header: &str, length: u64) -> Option<(u64, u64)> {
    let (start, end) = header.strip_prefix("bytes=")?.split_once('-')?;
    let start: u64 = start.trim().parse().ok()?;
    let end = match end.trim() {
        "" => length.checked_sub(1)?,
        end => end.parse::<u64>().ok()?.min(length.checked_sub(1)?),
    };
    (start <= end).then_some((start, end))
}

fn status(code: StatusCode, text: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(code)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(text.as_bytes().to_vec())
        .unwrap_or_default()
}

/// Answers one `media` request. Videos are served in ranges, so the player can seek.
pub fn serve(allowed: &Allowed, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let Some(path) = percent_decode(request.uri().path().trim_start_matches('/')) else {
        return status(StatusCode::BAD_REQUEST, "not a path");
    };
    let path = match allowed.playable(&path) {
        Ok(path) => path,
        // The reason names the path, which a link may have chosen.
        Err(_) => return status(StatusCode::FORBIDDEN, "not shown in an open thread"),
    };
    use std::io::{Read, Seek, SeekFrom};
    let Ok(mut file) = std::fs::File::open(&path) else {
        return status(StatusCode::NOT_FOUND, "the file is gone");
    };
    let Ok(length) = file.metadata().map(|m| m.len()) else {
        return status(StatusCode::NOT_FOUND, "the file is gone");
    };
    let mime = harness_core::media::mime_of(&path);
    let mut builder = Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::ACCEPT_RANGES, "bytes");
    if mime != "application/pdf" {
        builder = builder.header(
            header::CONTENT_SECURITY_POLICY,
            "default-src 'none'; frame-ancestors 'none'",
        );
    }
    if let Some(origin) = request
        .headers()
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        && (matches!(origin, "http://tauri.localhost" | "tauri://localhost")
            || cfg!(debug_assertions) && origin == "http://localhost:5173")
    {
        builder = builder
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin)
            .header(header::VARY, "Origin");
    }
    let wanted = request
        .headers()
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| range(value, length));
    let (offset, size) = wanted.map_or((0, length), |(start, end)| (start, end - start + 1));
    let mut bytes = Vec::new();
    if file.seek(SeekFrom::Start(offset)).is_err()
        || file.take(size).read_to_end(&mut bytes).is_err()
        || bytes.len() as u64 != size
    {
        return status(StatusCode::NOT_FOUND, "file changed during playback");
    }
    let response = match wanted {
        Some((start, end)) => builder
            .status(StatusCode::PARTIAL_CONTENT)
            .header(
                header::CONTENT_RANGE,
                format!("bytes {start}-{end}/{length}"),
            )
            .body(bytes),
        None => builder.status(StatusCode::OK).body(bytes),
    };
    response.unwrap_or_default()
}

/// Registers the protocol on the app.
pub fn protocol<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder
        .manage(Allowed::default())
        .register_uri_scheme_protocol(SCHEME, |context, request| {
            crate::viewer::access(context.app_handle(), context.webview_label(), |files, _| {
                Ok(serve(files, &request))
            })
            .unwrap_or_else(|_| status(StatusCode::FORBIDDEN, "Viewer closed"))
        })
}

/// Saves a file the user pasted, dropped or picked. The body is the file; the `name` header its
/// name, URI-encoded.
#[tauri::command(async)]
pub fn save_attachment(
    request: tauri::ipc::Request<'_>,
    threads: State<'_, std::sync::Arc<Threads>>,
    allowed: State<'_, Allowed>,
) -> Result<MediaFile, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("the attachment came without its bytes".into());
    };
    let name = request
        .headers()
        .get("name")
        .and_then(|value| value.to_str().ok())
        .and_then(percent_decode)
        .unwrap_or_else(|| "file".into());
    let deps = threads.deps();
    let file = harness_core::media::save(
        &deps.home,
        &name,
        bytes,
        deps.settings.media.attachment_max_mb,
    )
    .map_err(|error| error.to_string())?;
    allowed.allow(&file);
    Ok(file)
}

/// Only the isolated render protocol may execute an HTML attachment.
#[tauri::command]
pub async fn preview_html(
    window: tauri::WebviewWindow,
    threads: State<'_, std::sync::Arc<Threads>>,
    thread: String,
    path: String,
) -> Result<String, String> {
    crate::viewer::access(window.app_handle(), window.label(), |allowed, renders| {
        renders.check_thread(&thread)?;
        let file = allowed.check(&path)?;
        if !file
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("html") || ext.eq_ignore_ascii_case("htm"))
        {
            return Err("Not an HTML file".into());
        }
        let deps = threads.deps();
        let base = file.parent().ok_or("Missing parent folder")?;
        let id = harness_core::renders::store(
            &deps.home,
            &thread,
            base,
            None,
            Some(&path),
            &deps.settings.media,
        )?;
        renders.allow(&thread, &id)?;
        Ok(id)
    })
}

fn launch(program: &str, args: &[&std::ffi::OsStr]) -> Result<(), String> {
    std::process::Command::new(program)
        .args(args)
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("could not run {program}: {error}"))
}

/// Opens a file the thread shows in the system's own app for it.
#[tauri::command(async)]
pub fn open_media(window: tauri::WebviewWindow, path: String) -> Result<(), String> {
    let path = crate::viewer::access(window.app_handle(), window.label(), |files, _| {
        files.check(&path)
    })?;
    let program = if cfg!(windows) {
        "explorer"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    launch(program, &[path.as_os_str()])
}

/// Shows a file the thread shows in its folder, selected where the system can.
#[tauri::command(async)]
pub fn reveal_media(window: tauri::WebviewWindow, path: String) -> Result<(), String> {
    let path = crate::viewer::access(window.app_handle(), window.label(), |files, _| {
        files.check(&path)
    })?;
    if cfg!(windows) {
        let mut select = std::ffi::OsString::from("/select,");
        select.push(path.as_os_str());
        return launch("explorer", &[select.as_os_str()]);
    }
    if cfg!(target_os = "macos") {
        return launch("open", &[std::ffi::OsStr::new("-R"), path.as_os_str()]);
    }
    crate::open_folder(path.parent().unwrap_or(Path::new(".")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use harness_contracts::{MediaGroup, MediaKind};

    fn request(path: &str, range: Option<&str>) -> Request<Vec<u8>> {
        let mut builder = Request::builder().uri(format!("http://media.localhost/{path}"));
        if let Some(range) = range {
            builder = builder.header(header::RANGE, range);
        }
        builder.body(Vec::new()).unwrap()
    }

    fn encode(path: &Path) -> String {
        path.display()
            .to_string()
            .bytes()
            .map(|byte| match byte {
                b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'.' | b'-' | b'_' => {
                    (byte as char).to_string()
                }
                other => format!("%{other:02X}"),
            })
            .collect()
    }

    #[test]
    fn spec_68_serves_only_files_the_view_names_and_in_ranges() {
        let dir = tempfile::tempdir().unwrap();
        let shown = dir.path().join("shot.png");
        let hidden = dir.path().join("secret.txt");
        std::fs::write(&shown, b"0123456789").unwrap();
        std::fs::write(&hidden, b"no").unwrap();
        let allowed = Allowed::default();
        let file = MediaFile {
            path: shown.display().to_string(),
            kind: MediaKind::Image,
            bytes: 10,
        };
        let view_item = ThreadItem::Turn {
            summary: String::new(),
            seconds: None,
            input_tokens: 0,
            output_tokens: 0,
            items: vec![ThreadItem::Agent {
                text: String::new(),
                at: String::new(),
                media: vec![MediaGroup {
                    folder: None,
                    files: vec![file],
                    total: 1,
                }],
                diffs: Vec::new(),
            }],
        };
        let meta: harness_contracts::ThreadMeta = serde_json::from_value(serde_json::json!({
            "id": "t", "title": "t", "provider": "fake", "project": null, "createdAt": "",
            "sessionId": null, "model": null, "thoughtLevel": null, "trust": "standard",
            "pinned": false, "archived": false
        }))
        .unwrap();
        let mut view = harness_core::view::thread_view(meta, &[], Default::default(), false);
        // The image sits inside a folded turn.
        view.items = vec![view_item];
        allowed.allow_view(&view);
        assert!(allowed.check(&shown.display().to_string()).is_ok());
        // Another window reading its own thread leaves this one alone, until many have.
        view.items.clear();
        for other in 1..=OPEN_THREADS {
            assert!(allowed.check(&shown.display().to_string()).is_ok());
            view.meta.id = format!("other-{other}");
            allowed.allow_view(&view);
        }
        assert!(allowed.check(&shown.display().to_string()).is_err());
        allowed.grant(shown.clone());

        let whole = serve(&allowed, &request(&encode(&shown), None));
        assert_eq!(whole.status(), StatusCode::OK);
        assert_eq!(whole.headers()[header::CONTENT_TYPE], "image/png");
        assert_eq!(whole.body(), b"0123456789");

        let part = serve(&allowed, &request(&encode(&shown), Some("bytes=2-4")));
        assert_eq!(part.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(part.body(), b"234");
        assert_eq!(part.headers()[header::CONTENT_RANGE], "bytes 2-4/10");

        let refused = serve(&allowed, &request(&encode(&hidden), None));
        assert_eq!(refused.status(), StatusCode::FORBIDDEN);
        let script = serve(&allowed, &request("%3Cscript%3E", None));
        assert_eq!(
            script.headers()[header::CONTENT_TYPE],
            "text/plain; charset=utf-8"
        );
        assert!(!String::from_utf8_lossy(script.body()).contains("script"));
    }

    #[test]
    fn spec_76_files_require_a_named_path_and_only_the_app_can_read_them() {
        let dir = tempfile::tempdir().unwrap();
        let allowed = Allowed::default();
        for (name, mime) in [
            ("report.PDF", "application/pdf"),
            ("prices.csv", "text/csv"),
            ("prices.tsv", "text/tab-separated-values"),
            ("audio.mp3", "audio/mpeg"),
            ("audio.m4a", "audio/mp4"),
            ("audio.wav", "audio/wav"),
            ("audio.ogg", "audio/ogg"),
            ("notes.md", "text/plain"),
            ("code.ts", "application/octet-stream"),
            ("page.html", "application/octet-stream"),
        ] {
            let path = dir.path().join(name);
            std::fs::write(&path, b"example").unwrap();
            let mut req = request(&encode(&path), None);
            assert_eq!(serve(&allowed, &req).status(), StatusCode::FORBIDDEN);
            allowed.paths().insert(path);
            req.headers_mut()
                .insert(header::ORIGIN, "null".parse().unwrap());
            let response = serve(&allowed, &req);
            assert_eq!(response.headers()[header::CONTENT_TYPE], mime);
            assert!(
                !response
                    .headers()
                    .contains_key(header::ACCESS_CONTROL_ALLOW_ORIGIN)
            );
            req.headers_mut()
                .insert(header::ORIGIN, "http://tauri.localhost".parse().unwrap());
            let response = serve(&allowed, &req);
            assert_eq!(
                response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
                "http://tauri.localhost"
            );
            assert_eq!(response.body(), b"example");
        }
    }

    #[test]
    fn decodes_paths_and_ranges() {
        assert_eq!(
            percent_decode("C%3A%5Cshots%5Ca%20b.png").as_deref(),
            Some("C:\\shots\\a b.png")
        );
        assert_eq!(percent_decode("%zz"), None);
        assert_eq!(range("bytes=5-", 10), Some((5, 9)));
        assert_eq!(range("bytes=5-99", 10), Some((5, 9)));
        assert_eq!(range("bytes=9-2", 10), None);
    }
}
