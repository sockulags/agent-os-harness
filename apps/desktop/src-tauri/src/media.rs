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
    /// Film and sound on slides. These can be played, and not opened in other apps.
    played: Mutex<HashSet<PathBuf>>,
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

    pub(crate) fn play(&self, path: PathBuf) {
        self.played
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert(path);
    }

    /// What the window for the audience may read: the films and sounds of the slides, and no more.
    pub(crate) fn only_played(&self) -> Self {
        let only = Self::default();
        let played = self
            .played
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        only.played
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone_from(&played);
        drop(played);
        only
    }

    fn playable(&self, path: &str) -> Result<PathBuf, String> {
        self.check(path).or_else(|error| {
            let path = PathBuf::from(path);
            let current = self
                .proof
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            let played = self
                .played
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            // Something else may lie there by now, such as a link that leads away.
            if (current.1.contains(&path) || played.contains(&path))
                && path.canonicalize().ok().as_ref() == Some(&path)
            {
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
pub(crate) fn percent_decode(text: &str) -> Option<String> {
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
    launch(crate::file_manager(), &[path.as_os_str()])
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
mod tests;
