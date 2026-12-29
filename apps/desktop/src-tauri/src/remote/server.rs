//! The web server phones talk to. It listens on this computer only; Tailscale brings requests
//! from the user's other devices. The page itself is public. Everything else needs a paired key.
use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, Path, Query, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, Uri, header};
use axum::middleware::{self, Next};
use axum::response::sse::{Event, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use futures_util::future::BoxFuture;
use futures_util::stream::{self, Stream};
use serde::Deserialize;
use tokio::sync::broadcast;

use super::push::Push;
use super::store::{Keys, Store, now};

const COOKIE: &str = "harness_device";
/// Browsers keep a cookie for at most 400 days.
const COOKIE_SECONDS: u32 = 400 * 24 * 3600;
const PING: Duration = Duration::from_secs(15);
const BODY_LIMIT: usize = 128 * 1024 * 1024;
/// Anyone in the tailnet may send this much.
const PAIR_LIMIT: usize = 1024;
/// For answers that are not pages: nothing in them may run if a link opens one.
const DATA_POLICY: &str = "default-src 'none'; frame-ancestors 'none'; sandbox";
/// The page's own rules. The desktop's name addresses only its webview can reach.
const PAGE_POLICY: &str = "default-src 'self'; style-src 'self' 'unsafe-inline'; \
    font-src 'self' data:; img-src 'self' data: blob:; media-src 'self' blob:; \
    object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/// These act on the computer's own screen or all of its data, or decide who may connect.
const COMPUTER_ONLY: &[&str] = &[
    "audience_follow",
    "audience_say",
    "cancel_import",
    "check_backup",
    "choose_project",
    "close_audience",
    "export_backup",
    "import_backup",
    "open_audience",
    "open_backup",
    "open_logs",
    "open_media",
    "open_thread_folder",
    "open_viewer",
    "open_web_link",
    "reveal_media",
    "tell_audience",
    "turn_audience",
    "save_slides_pdf",
    "viewer_annotation",
    "viewer_content",
    "window_shell",
];

pub enum Input {
    Json(serde_json::Value),
    File { name: HeaderValue, bytes: Vec<u8> },
}

/// A command's answer: JSON text, or the JSON it was refused with.
pub type Answer = Result<String, serde_json::Value>;
pub type Notice = (&'static str, String);

/// The app behind the server.
pub trait Host: Send + Sync + 'static {
    fn version(&self) -> String;
    fn asset(&self, path: &str) -> Option<(String, Vec<u8>)>;
    fn call(&self, command: String, input: Input) -> BoxFuture<'static, Answer>;
    fn media(&self, request: &Request<Vec<u8>>) -> Response<Vec<u8>>;
    fn page(&self, request: &Request<Vec<u8>>) -> Option<Response<Vec<u8>>>;
    fn notices(&self) -> broadcast::Receiver<Notice>;
    /// The paired phones changed.
    fn paired(&self);
}

#[derive(Clone)]
pub struct Server {
    pub store: Arc<Store>,
    pub host: Arc<dyn Host>,
    pub push: Arc<Push>,
}

pub fn router(server: Server) -> Router {
    let private = Router::new()
        .route("/api/session", get(session))
        .route("/api/call/{command}", post(call))
        .route("/api/events", get(events))
        .route("/media", get(media))
        .route("/render/{id}", get(render))
        .layer(middleware::from_fn_with_state(server.clone(), paired_only));
    Router::new()
        .route(
            "/api/pair",
            post(pair).layer(DefaultBodyLimit::max(PAIR_LIMIT)),
        )
        .route("/lib/chart.js", get(chart))
        .merge(private)
        .fallback(get(asset))
        .layer(DefaultBodyLimit::max(BODY_LIMIT))
        .layer(middleware::from_fn(guard))
        .with_state(server)
}

/// Refuses the public internet and other sites' forms. A site cannot add the header without
/// asking first, and nothing here answers that question.
async fn guard(request: Request, next: Next) -> Response {
    let headers = request.headers();
    if headers.contains_key("tailscale-funnel-request") {
        return StatusCode::FORBIDDEN.into_response();
    }
    if request.method() != "GET" && request.method() != "HEAD" && !headers.contains_key("x-harness")
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    if !headers.contains_key(header::CONTENT_SECURITY_POLICY) {
        headers.insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(DATA_POLICY),
        );
    }
    if !headers.contains_key(header::CACHE_CONTROL) {
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    response
}

fn key(headers: &HeaderMap) -> Option<&str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .find_map(|pair| pair.trim().strip_prefix(COOKIE)?.strip_prefix('='))
}

#[derive(Clone)]
struct DeviceId(String);

async fn paired_only(State(server): State<Server>, mut request: Request, next: Next) -> Response {
    let id = key(request.headers()).and_then(|key| server.store.device(key, now()));
    let Some(id) = id else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    request.extensions_mut().insert(DeviceId(id));
    next.run(request).await
}

#[derive(Deserialize)]
struct Pairing {
    code: String,
}

fn device_name(agent: &str) -> &'static str {
    ["iPhone", "iPad", "Android", "Macintosh", "Windows"]
        .into_iter()
        .find(|name| agent.contains(name))
        .map_or("Browser", |name| {
            if name == "Macintosh" {
                "Mac or iPad"
            } else {
                name
            }
        })
}

async fn pair(
    State(server): State<Server>,
    headers: HeaderMap,
    axum::Json(body): axum::Json<Pairing>,
) -> Response {
    let agent = headers
        .get(header::USER_AGENT)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    match server.store.pair(&body.code, device_name(agent), now()) {
        Ok(Keys { key, proof }) => {
            server.host.paired();
            let cookie = format!(
                "{COOKIE}={key}; Max-Age={COOKIE_SECONDS}; Path=/; HttpOnly; Secure; SameSite=Strict"
            );
            let proof = axum::Json(serde_json::json!({ "proof": proof }));
            ([(header::SET_COOKIE, cookie)], proof).into_response()
        }
        Err(reason) => (StatusCode::FORBIDDEN, reason).into_response(),
    }
}

fn proven(server: &Server, id: &str, headers: &HeaderMap) -> bool {
    headers
        .get("x-harness")
        .and_then(|value| value.to_str().ok())
        .is_some_and(|proof| server.store.proves(id, proof))
}

async fn session(
    State(server): State<Server>,
    axum::Extension(DeviceId(id)): axum::Extension<DeviceId>,
    headers: HeaderMap,
) -> StatusCode {
    if proven(&server, &id, &headers) {
        StatusCode::NO_CONTENT
    } else {
        StatusCode::UNAUTHORIZED
    }
}

fn allowed(command: &str) -> bool {
    command
        .bytes()
        .all(|byte| byte.is_ascii_lowercase() || byte == b'_')
        && !command.starts_with("remote_")
        && !COMPUTER_ONLY.contains(&command)
}

async fn call(
    State(server): State<Server>,
    axum::Extension(DeviceId(id)): axum::Extension<DeviceId>,
    Path(command): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    // The body may have taken long to arrive, and the phone may be removed by now.
    if !proven(&server, &id, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    if !allowed(&command) {
        let reason = serde_json::json!("This works only on the computer.");
        return (StatusCode::UNPROCESSABLE_ENTITY, axum::Json(reason)).into_response();
    }
    let input = if matches!(command.as_str(), "save_attachment" | "add_thread_file") {
        let Some(name) = headers.get("name").cloned() else {
            return StatusCode::BAD_REQUEST.into_response();
        };
        Input::File {
            name,
            bytes: body.into(),
        }
    } else {
        match serde_json::from_slice(&body) {
            Ok(value) => Input::Json(value),
            Err(_) => return StatusCode::BAD_REQUEST.into_response(),
        }
    };
    // These belong to the phone that asks, which the app's own commands do not know about.
    let answer = match (command.strip_prefix("push_"), input) {
        (Some(command), Input::Json(input)) => server.push.call(&id, command, input),
        (_, input) => server.host.call(command, input).await,
    };
    match answer {
        Ok(json) => ([(header::CONTENT_TYPE, "application/json")], json).into_response(),
        Err(reason) => (StatusCode::UNPROCESSABLE_ENTITY, axum::Json(reason)).into_response(),
    }
}

/// An event that says it all by its name. Browsers drop an event without data, so it carries some.
fn signal(name: &str) -> Event {
    Event::default().event(name).data("null")
}

/// What changes in the app, as it happens. The stream ends when the phone is forgotten.
async fn events(
    State(server): State<Server>,
    axum::Extension(DeviceId(id)): axum::Extension<DeviceId>,
) -> Sse<impl Stream<Item = Result<Event, std::convert::Infallible>>> {
    let hello = Event::default().event("hello").data(server.host.version());
    let start = (server.host.notices(), Some(hello), server, id);
    Sse::new(stream::unfold(
        start,
        |(mut notices, hello, server, id)| async {
            let event = match hello {
                Some(hello) => hello,
                None => match tokio::time::timeout(PING, notices.recv()).await {
                    Ok(Ok((name, payload))) => Event::default().event(name).data(payload),
                    Ok(Err(broadcast::error::RecvError::Lagged(_))) => signal("resync"),
                    Ok(Err(broadcast::error::RecvError::Closed)) => return None,
                    Err(_) => signal("ping"),
                },
            };
            if !server.store.allows(&id) {
                return None;
            }
            Some((Ok(event), (notices, None, server, id)))
        },
    ))
}

#[derive(Deserialize)]
struct MediaPath {
    path: String,
}

fn percent_encode(text: &str) -> String {
    text.bytes().map(|byte| format!("%{byte:02X}")).collect()
}

/// The app's own protocols answer; they get the same request the webview would send.
async fn local(
    uri: String,
    headers: &HeaderMap,
    answer: impl FnOnce(&Request<Vec<u8>>) -> Option<Response<Vec<u8>>> + Send + 'static,
) -> Response {
    let mut request = Request::builder().uri(uri);
    if let Some(range) = headers.get(header::RANGE) {
        request = request.header(header::RANGE, range);
    }
    let Ok(request) = request.body(Vec::new()) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    match tokio::task::spawn_blocking(move || answer(&request)).await {
        Ok(Some(response)) => response.map(Body::from),
        Ok(None) => StatusCode::NOT_FOUND.into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

async fn media(
    State(server): State<Server>,
    Query(MediaPath { path }): Query<MediaPath>,
    headers: HeaderMap,
) -> Response {
    let uri = format!("/{}", percent_encode(&path));
    let mut response = local(uri, &headers, move |request| {
        Some(server.host.media(request))
    })
    .await;
    // The viewer shows a PDF in a frame of the page, as the desktop does.
    if response.headers().get(header::CONTENT_TYPE)
        == Some(&HeaderValue::from_static("application/pdf"))
    {
        response.headers_mut().insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("frame-ancestors 'self'"),
        );
    }
    response
}

async fn chart(State(server): State<Server>, headers: HeaderMap) -> Response {
    local("/lib/chart.js".into(), &headers, move |request| {
        server.host.page(request)
    })
    .await
}

/// An agent's page. Its policy names the desktop's address for the chart library, so this adds
/// the one the phone uses. The policy's sandbox keeps the page away from the phone's key.
async fn render(
    State(server): State<Server>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Response {
    let mut response = local(format!("/{id}"), &headers, move |request| {
        server.host.page(request)
    })
    .await;
    let host = headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        .filter(|host| {
            host.bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b".-:".contains(&byte))
        });
    let policy = response
        .headers()
        .get(header::CONTENT_SECURITY_POLICY)
        .and_then(|value| value.to_str().ok());
    if let (Some(host), Some(policy)) = (host, policy) {
        let policy = policy.replace(
            "script-src ",
            &format!("script-src https://{host}/lib/chart.js http://{host}/lib/chart.js "),
        );
        if let Ok(policy) = HeaderValue::from_str(&policy) {
            response
                .headers_mut()
                .insert(header::CONTENT_SECURITY_POLICY, policy);
        }
    }
    response
}

async fn asset(State(server): State<Server>, uri: Uri) -> Response {
    let path = match uri.path() {
        "/" => "/index.html",
        path => path,
    };
    let Some((kind, bytes)) = server.host.asset(path) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    // Built files carry a hash of their content in the name.
    let cache = if path.starts_with("/assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    let kind = if path.ends_with(".webmanifest") {
        "application/manifest+json".to_owned()
    } else {
        kind
    };
    (
        [
            (header::CONTENT_TYPE, kind.as_str()),
            (header::CACHE_CONTROL, cache),
            (header::CONTENT_SECURITY_POLICY, PAGE_POLICY),
        ],
        bytes,
    )
        .into_response()
}

#[cfg(test)]
#[path = "server_tests.rs"]
mod tests;
