use super::*;
use std::sync::Mutex;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

struct Fake {
    notices: broadcast::Sender<Notice>,
    calls: Mutex<Vec<String>>,
}

impl Host for Fake {
    fn version(&self) -> String {
        "1.2.3".into()
    }
    fn asset(&self, path: &str) -> Option<(String, Vec<u8>)> {
        match path {
            "/index.html" => Some(("text/html".into(), b"<html>".to_vec())),
            "/sw.js" => Some(("text/javascript".into(), b"self".to_vec())),
            _ => None,
        }
    }
    fn call(&self, command: String, input: Input) -> BoxFuture<'static, Answer> {
        let input = match input {
            Input::Json(value) => value.to_string(),
            Input::File { name, bytes } => format!("{name:?} {}", bytes.len()),
        };
        self.calls
            .lock()
            .unwrap()
            .push(format!("{command} {input}"));
        Box::pin(async move {
            if command == "fails" {
                return Err("no".into());
            }
            Ok("[1]".into())
        })
    }
    fn media(&self, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
        let range = request.headers().get(header::RANGE);
        Response::new(format!("{} {range:?}", request.uri()).into_bytes())
    }
    fn page(&self, request: &Request<Vec<u8>>) -> Option<Response<Vec<u8>>> {
        let mut response = Response::new(request.uri().to_string().into_bytes());
        response.headers_mut().insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("sandbox allow-scripts; script-src 'unsafe-inline'"),
        );
        Some(response)
    }
    fn notices(&self) -> broadcast::Receiver<Notice> {
        self.notices.subscribe()
    }
    fn paired(&self) {}
}

struct Running {
    port: u16,
    store: Arc<Store>,
    host: Arc<Fake>,
    proof: Mutex<String>,
    _dir: tempfile::TempDir,
}

async fn running() -> Running {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(dir.path().join("remote.json")).0);
    store.set_enabled(true).unwrap();
    let host = Arc::new(Fake {
        notices: broadcast::channel(8).0,
        calls: Mutex::default(),
    });
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let app = router(Server {
        store: Arc::clone(&store),
        host: host.clone(),
        push: Push::new(Arc::clone(&store)),
    });
    tokio::spawn(async move { axum::serve(listener, app).await });
    Running {
        port,
        store,
        host,
        proof: Mutex::default(),
        _dir: dir,
    }
}

impl Running {
    async fn open(&self, line: &str, headers: &str, body: &str) -> TcpStream {
        let mut stream = TcpStream::connect(("127.0.0.1", self.port)).await.unwrap();
        let length = body.len();
        let text = format!(
            "{line} HTTP/1.1\r\nHost: pc.ts.net:1\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {length}\r\n{headers}\r\n{body}"
        );
        stream.write_all(text.as_bytes()).await.unwrap();
        stream
    }

    async fn send(&self, line: &str, headers: &str, body: &str) -> String {
        let mut text = String::new();
        let mut stream = self.open(line, headers, body).await;
        stream.read_to_string(&mut text).await.unwrap();
        text
    }

    async fn cookie(&self) -> String {
        let (code, _) = self.store.new_code(now()).unwrap();
        let body = format!(r#"{{"code":"{code}"}}"#);
        let answer = self.send("POST /api/pair", "x-harness: 1\r\n", &body).await;
        assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
        let proof = answer.split('"').nth_back(1).unwrap();
        let line = answer
            .lines()
            .find_map(|line| line.strip_prefix("set-cookie: "))
            .unwrap();
        for rule in ["HttpOnly", "Secure", "SameSite=Strict"] {
            assert!(line.contains(rule), "{line}");
        }
        *self.proof.lock().unwrap() = format!("x-harness: {proof}\r\n");
        format!("Cookie: {}\r\n", line.split(';').next().unwrap())
    }

    fn proof(&self) -> String {
        self.proof.lock().unwrap().clone()
    }
}

#[tokio::test]
async fn a_stranger_gets_the_page_and_nothing_else() {
    let app = running().await;
    assert!(app.send("GET /", "", "").await.starts_with("HTTP/1.1 200"));
    let guess = format!("Cookie: {COOKIE}=guess\r\nx-harness: 1\r\n");
    for line in [
        "GET /api/session",
        "GET /api/events",
        "GET /media?path=C%3A%5Ca.png",
        "GET /render/a",
        "POST /api/call/list_threads",
    ] {
        for headers in ["x-harness: 1\r\n", &guess] {
            let answer = app.send(line, headers, "{}").await;
            assert!(answer.starts_with("HTTP/1.1 401"), "{line}: {answer}");
        }
    }
    assert!(app.host.calls.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_paired_phone_runs_commands_except_the_computers_own() {
    let app = running().await;
    let cookie = app.cookie().await;
    let headers = format!("{cookie}{}", app.proof());
    let answer = app
        .send("POST /api/call/list_threads", &headers, r#"{"a":1}"#)
        .await;
    assert!(answer.starts_with("HTTP/1.1 200") && answer.ends_with("[1]"));
    let failed = app.send("POST /api/call/fails", &headers, "{}").await;
    assert!(failed.starts_with("HTTP/1.1 422") && failed.ends_with("\"no\""));
    for command in [
        "remote_pair",
        "remote_enable",
        "open_media",
        "plugin:x|y",
        "check_backup",
        "export_backup",
        "open_backup",
        "import_backup",
        "cancel_import",
    ] {
        let line = format!("POST /api/call/{command}");
        let answer = app.send(&line, &headers, "{}").await;
        assert!(answer.starts_with("HTTP/1.1 422"), "{answer}");
    }
    let named = format!("{headers}name: a.png\r\n");
    app.send("POST /api/call/save_attachment", &named, "123")
        .await;
    let named = format!("{headers}name: t/docs%2Fa.mp4\r\n");
    app.send("POST /api/call/add_thread_file", &named, "12")
        .await;
    assert_eq!(
        *app.host.calls.lock().unwrap(),
        [
            r#"list_threads {"a":1}"#,
            "fails {}",
            r#"save_attachment "a.png" 3"#,
            r#"add_thread_file "t/docs%2Fa.mp4" 2"#
        ]
    );
}

#[tokio::test]
async fn the_cookie_alone_runs_nothing_and_a_removed_phone_cannot_finish_a_request() {
    let app = running().await;
    let cookie = app.cookie().await;
    let leaked = format!("{cookie}x-harness: 1\r\n");
    for line in ["POST /api/call/list_threads", "GET /api/session"] {
        let answer = app.send(line, &leaked, "{}").await;
        assert!(answer.starts_with("HTTP/1.1 401"), "{answer}");
    }
    let headers = format!("{cookie}{}", app.proof());
    let session = app.send("GET /api/session", &headers, "").await;
    assert!(session.starts_with("HTTP/1.1 204"), "{session}");

    let mut stream = TcpStream::connect(("127.0.0.1", app.port)).await.unwrap();
    let start = format!(
        "POST /api/call/list_threads HTTP/1.1\r\nHost: a\r\nConnection: close\r\nExpect: 100-continue\r\nContent-Length: 2\r\n{headers}\r\n"
    );
    stream.write_all(start.as_bytes()).await.unwrap();
    // Hyper asks for the body once paired_only has admitted the request.
    const READY: &[u8] = b"HTTP/1.1 100 Continue\r\n\r\n";
    let mut response = [0; READY.len()];
    tokio::time::timeout(Duration::from_secs(10), stream.read_exact(&mut response))
        .await
        .expect("server asked for the body")
        .unwrap();
    assert_eq!(response, READY);
    app.store.forget(&app.store.devices()[0].id).unwrap();
    stream.write_all(b"{}").await.unwrap();
    let mut answer = String::new();
    stream.read_to_string(&mut answer).await.unwrap();
    assert!(answer.starts_with("HTTP/1.1 401"), "{answer}");
    assert!(app.host.calls.lock().unwrap().is_empty());
}

#[tokio::test]
async fn strangers_cannot_send_much_and_data_never_runs_as_a_page() {
    let app = running().await;
    let large = format!(r#"{{"code":"{}"}}"#, "a".repeat(PAIR_LIMIT));
    let refused = app.send("POST /api/pair", "x-harness: 1\r\n", &large).await;
    assert!(refused.starts_with("HTTP/1.1 413"), "{refused}");
    let cookie = app.cookie().await;
    let media = app.send("GET /media?path=%3Cscript%3E", &cookie, "").await;
    assert!(media.contains("default-src 'none'; frame-ancestors 'none'; sandbox"));
}

#[tokio::test]
async fn another_site_and_the_public_internet_are_refused() {
    let app = running().await;
    let cookie = app.cookie().await;
    let forged = app.send("POST /api/call/list_threads", &cookie, "{}").await;
    assert!(forged.starts_with("HTTP/1.1 403"));
    let public = format!("{cookie}Tailscale-Funnel-Request: ?1\r\n");
    assert!(
        app.send("GET /", &public, "")
            .await
            .starts_with("HTTP/1.1 403")
    );
    assert!(app.host.calls.lock().unwrap().is_empty());
}

#[tokio::test]
async fn files_and_pages_reach_the_apps_protocols() {
    let app = running().await;
    let cookie = app.cookie().await;
    let ranged = format!("{cookie}Range: bytes=0-1\r\n");
    let media = app
        .send("GET /media?path=C%3A%5Ca%20b.png", &ranged, "")
        .await;
    assert!(media.contains("/%43%3A%5C%61%20%62%2E%70%6E%67"), "{media}");
    assert!(media.contains("bytes=0-1"));
    let page = app.send("GET /render/plot1", &cookie, "").await;
    assert!(page.ends_with("/plot1"), "{page}");
    assert!(page.contains("sandbox allow-scripts; script-src https://pc.ts.net:1/lib/chart.js"));
    let chart = app.send("GET /lib/chart.js", "", "").await;
    assert!(chart.ends_with("/lib/chart.js"), "{chart}");
}

#[tokio::test]
async fn events_stream_until_the_phone_is_forgotten() {
    tokio::time::timeout(Duration::from_secs(30), check_events())
        .await
        .expect("event stream ended");
}

async fn check_events() {
    let app = running().await;
    let cookie = app.cookie().await;
    let mut stream = app.open("GET /api/events", &cookie, "").await;
    let mut seen = String::new();
    let mut buffer = [0; 1024];
    while !seen.contains("1.2.3") {
        let count = stream.read(&mut buffer).await.unwrap();
        assert!(count > 0, "{seen}");
        seen.push_str(&String::from_utf8_lossy(&buffer[..count]));
    }
    app.host
        .notices
        .send(("thread-changed", "\"t1\"".into()))
        .unwrap();
    while !seen.contains("data: \"t1\"") {
        let count = stream.read(&mut buffer).await.unwrap();
        assert!(count > 0, "{seen}");
        seen.push_str(&String::from_utf8_lossy(&buffer[..count]));
    }
    let id = app.store.devices()[0].id.clone();
    app.store.forget(&id).unwrap();
    app.host
        .notices
        .send(("thread-changed", "\"secret\"".into()))
        .unwrap();
    let mut rest = String::new();
    stream.read_to_string(&mut rest).await.unwrap();
    assert!(!rest.contains("secret"));
    let after = app.send("GET /api/session", &cookie, "").await;
    assert!(after.starts_with("HTTP/1.1 401"));
}

/// Reads until the stream holds `last`, and gives the events as they are on the wire.
async fn wire(stream: &mut TcpStream, last: &str) -> Vec<String> {
    let mut seen = String::new();
    let mut buffer = [0; 1024];
    while !seen.contains(last) {
        let count = stream.read(&mut buffer).await.unwrap();
        assert!(count > 0, "{seen}");
        seen.push_str(&String::from_utf8_lossy(&buffer[..count]));
    }
    // Each event is one chunk: its size, its text and an empty line.
    let body = seen.split_once("\r\n\r\n").map_or(&*seen, |(_, body)| body);
    body.split("\r\n")
        .filter(|part| part.starts_with("event: "))
        .map(str::to_owned)
        .collect()
}

/// The page's own test reads the same file through a parser that follows the standard.
/// The file cannot end in the last event's empty line.
fn fixture() -> Vec<String> {
    concat!(
        include_str!("../../../src/fixtures/remote-events.txt"),
        "\n"
    )
    .split_inclusive("\n\n")
    .map(str::to_owned)
    .collect()
}

#[tokio::test]
async fn a_quiet_stream_pings_with_data_so_the_browser_delivers_it() {
    let app = running().await;
    let cookie = app.cookie().await;
    let mut stream = app.open("GET /api/events", &cookie, "").await;
    let hello = wire(&mut stream, "1.2.3\n\n").await;
    // With nothing else to do, the paused clock jumps to the ping.
    tokio::time::pause();
    let before = tokio::time::Instant::now();
    let ping = wire(&mut stream, "event: ping\n").await;
    assert!(before.elapsed() >= PING && before.elapsed() < PING * 2);
    assert_eq!([hello, ping].concat(), fixture()[..2]);
}

#[tokio::test]
async fn a_phone_that_missed_events_is_told_to_read_again() {
    let app = running().await;
    let cookie = app.cookie().await;
    let mut stream = app.open("GET /api/events", &cookie, "").await;
    wire(&mut stream, "1.2.3\n\n").await;
    // One more than the queue holds, before the stream gets a turn.
    for number in 0..9 {
        let changed = ("thread-changed", format!("\"t{number}\""));
        app.host.notices.send(changed).unwrap();
    }
    let events = wire(&mut stream, "\"t8\"\n\n").await;
    assert_eq!(events[0], fixture()[2]);
    assert_eq!(events[1], "event: thread-changed\ndata: \"t1\"\n\n");
    assert_eq!(events.len(), 9);
}

#[tokio::test]
async fn the_service_worker_covers_the_whole_app_and_is_never_kept_stale() {
    let app = running().await;
    // Its scope is the folder it is served from, so the root needs no extra header.
    let worker = app.send("GET /sw.js", "", "").await;
    assert!(worker.starts_with("HTTP/1.1 200") && worker.ends_with("self"));
    assert!(worker.contains("content-type: text/javascript\r\n"));
    assert!(worker.contains("cache-control: no-cache\r\n"));
}

#[tokio::test]
async fn notifications_need_both_keys_and_a_known_push_service() {
    let app = running().await;
    let cookie = app.cookie().await;
    let id = app.store.devices()[0].id.clone();
    let body = |endpoint: &str| {
        serde_json::json!({ "subscription": {
            "endpoint": endpoint,
            "p256dh": "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
            "auth": "BTBZMqHH6r4Tts7J_aSIgg",
        }})
        .to_string()
    };
    let good = body("https://web.push.apple.com/abc");
    let subscribe = "POST /api/call/push_subscribe";
    let leaked = format!("{cookie}x-harness: 1\r\n");
    for headers in ["x-harness: 1\r\n", &leaked] {
        let answer = app.send(subscribe, headers, &good).await;
        assert!(answer.starts_with("HTTP/1.1 401"), "{answer}");
    }
    assert!(app.store.subscribed().is_empty());

    let headers = format!("{cookie}{}", app.proof());
    let inside = app
        .send(subscribe, &headers, &body("https://127.0.0.1/abc"))
        .await;
    assert!(inside.starts_with("HTTP/1.1 422"), "{inside}");
    let answer = app.send(subscribe, &headers, &good).await;
    assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
    assert_eq!(app.store.subscribed(), [id]);
    let status = app.send("POST /api/call/push_status", &headers, "{}").await;
    assert!(status.contains(r#""subscribed":true"#), "{status}");
    assert!(!status.contains(&app.store.push_key().unwrap()));
    let off = app
        .send("POST /api/call/push_unsubscribe", &headers, "{}")
        .await;
    assert!(off.starts_with("HTTP/1.1 200") && app.store.subscribed().is_empty());
    let unknown = app.send("POST /api/call/push_x", &headers, "{}").await;
    assert!(unknown.starts_with("HTTP/1.1 422"), "{unknown}");
    assert!(app.host.calls.lock().unwrap().is_empty());
}
