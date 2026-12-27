use super::*;
use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, Uri};
use axum::response::IntoResponse;
use harness_contracts::PushKind;
use tokio::sync::mpsc;

type Request = (Uri, HeaderMap, Bytes);

/// A push service on this computer that gives the next of `answers` to each request.
struct Fake {
    push: Arc<Push>,
    id: String,
    seen: mpsc::UnboundedReceiver<Request>,
    _dir: tempfile::TempDir,
}

impl Fake {
    async fn request(&mut self) -> Request {
        tokio::time::timeout(Duration::from_secs(30), self.seen.recv())
            .await
            .expect("push reached the service")
            .unwrap()
    }
}

#[derive(Clone)]
struct Service {
    answers: Arc<std::sync::Mutex<std::collections::VecDeque<u16>>>,
    seen: mpsc::UnboundedSender<Request>,
}

async fn answer(
    State(service): State<Service>,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
) -> impl IntoResponse {
    service.seen.send((uri, headers, body)).unwrap();
    let status = service.answers.lock().unwrap().pop_front().unwrap();
    (
        axum::http::StatusCode::from_u16(status).unwrap(),
        [("location", "/elsewhere")],
    )
}

fn phone() -> (Arc<Store>, String, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(dir.path().join("remote.json")).0);
    store.set_enabled(true).unwrap();
    let (code, _) = store.new_code(1).unwrap();
    store.pair(&code, "iPhone", 1).unwrap();
    let id = store.devices()[0].id.clone();
    (store, id, dir)
}

async fn fake(answers: &[u16]) -> Fake {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("http://{}/device", listener.local_addr().unwrap());
    let (sender, seen) = mpsc::unbounded_channel();
    let service = Service {
        answers: Arc::new(std::sync::Mutex::new(answers.iter().copied().collect())),
        seen: sender,
    };
    let router = Router::new().fallback(answer).with_state(service);
    tokio::spawn(async move { axum::serve(listener, router).await });
    let (store, id, dir) = phone();
    store
        .subscribe(&id, webpush::tests::subscription(&address))
        .unwrap();
    let push = Arc::new(Push {
        store,
        client: OnceLock::new(),
        open: watch::Sender::default(),
        endpoint: |url| Url::parse(url).map_err(|error| error.to_string()),
        retries: [Duration::ZERO; 2],
    });
    Fake {
        push,
        id,
        seen,
        _dir: dir,
    }
}

fn message() -> PushMessage {
    PushMessage {
        title: "Fix the build".into(),
        kind: PushKind::Answer,
        thread: Some("t1".into()),
    }
}

#[tokio::test]
async fn a_message_reaches_the_service_signed_and_readable_only_by_the_phone() {
    let mut fake = fake(&[201]).await;
    fake.push.send(PushMessage {
        title: "å".repeat(500),
        ..message()
    });
    let (_, headers, body) = fake.request().await;
    assert_eq!(headers["content-encoding"], "aes128gcm");
    assert_eq!(headers["ttl"], "86400");
    let signed = headers["authorization"].to_str().unwrap();
    let public = webpush::public_key(&fake.push.store.push_key().unwrap()).unwrap();
    assert!(signed.starts_with("vapid t=") && signed.ends_with(&public));
    let text = String::from_utf8(webpush::tests::open(&body)).unwrap();
    let title = format!("{}…", "å".repeat(TITLE));
    assert_eq!(
        text,
        format!(r#"{{"title":"{title}","kind":"answer","thread":"t1"}}"#)
    );
}

#[tokio::test]
async fn a_subscription_the_browser_gave_up_is_removed() {
    for status in [404, 410] {
        let fake = fake(&[status]).await;
        fake.push.deliver(&fake.id, &message()).await.unwrap();
        assert!(fake.push.store.subscribed().is_empty());
        assert!(fake.push.store.allows(&fake.id));
    }
}

#[tokio::test]
async fn trouble_is_tried_again_a_few_times_and_a_refusal_is_not() {
    let mut twice = fake(&[503, 429, 201]).await;
    twice.push.deliver(&twice.id, &message()).await.unwrap();
    for _ in 0..3 {
        assert!(twice.seen.try_recv().is_ok());
    }
    let down = fake(&[500, 500, 500]).await;
    assert!(down.push.deliver(&down.id, &message()).await.is_err());

    let mut refused = fake(&[403]).await;
    let error = refused.push.deliver(&refused.id, &message()).await;
    assert_eq!(
        error.unwrap_err(),
        "the push service answered 403 Forbidden"
    );
    assert!(refused.seen.try_recv().is_ok() && refused.seen.try_recv().is_err());
    assert_eq!(refused.push.store.subscribed(), [refused.id]);
}

#[tokio::test]
async fn a_redirect_is_not_followed() {
    let mut fake = fake(&[307]).await;
    assert!(fake.push.deliver(&fake.id, &message()).await.is_err());
    assert_eq!(fake.request().await.0.path(), "/device");
    assert!(fake.seen.try_recv().is_err());
}

#[tokio::test]
async fn an_unreachable_service_is_an_error_that_does_not_name_the_address() {
    let fake = fake(&[]).await;
    let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}/device", closed.local_addr().unwrap());
    drop(closed);
    let subscription = webpush::tests::subscription(&address);
    fake.push.store.subscribe(&fake.id, subscription).unwrap();
    let error = fake.push.deliver(&fake.id, &message()).await.unwrap_err();
    assert!(!error.contains("device"), "{error}");
}

fn says(push: &Push, id: &str, open: bool) {
    let input = serde_json::json!({ "open": open });
    assert_eq!(push.call(id, "open", input).unwrap(), "null");
}

#[tokio::test(start_paused = true)]
async fn a_phone_with_the_app_open_is_left_alone_until_it_is_put_away() {
    let (store, id, _dir) = phone();
    let push = Push::new(store);
    assert!(!push.shows(&id, Instant::now()).await, "it never opened");

    says(&push, &id, true);
    let since = Instant::now();
    tokio::time::advance(Duration::from_secs(1)).await;
    // Nothing is known yet, so it waits for the phone's next word.
    let (shown, ()) = tokio::join!(push.shows(&id, since), async { says(&push, &id, true) });
    assert!(shown);
    let since = Instant::now();
    let (shown, ()) = tokio::join!(push.shows(&id, since), async { says(&push, &id, false) });
    assert!(!shown, "put away right after");

    says(&push, &id, true);
    let since = Instant::now();
    assert!(!push.shows(&id, since).await, "it went silent");
    assert_eq!(since.elapsed(), OPEN);
}
