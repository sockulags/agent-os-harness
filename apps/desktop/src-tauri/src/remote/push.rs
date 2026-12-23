//! Notifications to phones while the web app is closed. The browser maker's push service carries
//! them, encrypted for the phone. Everything here may fail without a thread noticing.
use std::collections::HashMap;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use harness_contracts::{PhoneSubscription, PushMessage, PushStatus};
use reqwest::{Client, StatusCode, Url, header, redirect};
use serde::Deserialize;
use tokio::sync::watch;
use tokio::time::Instant;

use super::store::{Store, now};
use super::webpush;

const TIMEOUT: Duration = Duration::from_secs(15);
/// The computer's own network may just have come back.
const RETRIES: [Duration; 2] = [Duration::from_secs(5), Duration::from_secs(60)];
/// How long a phone counts as open after it last said so. It says so every 15 seconds.
const OPEN: Duration = Duration::from_secs(30);
/// How long the push service keeps a message for a phone it cannot reach.
const KEEP_SECONDS: u32 = 24 * 3600;
const TITLE: usize = 100;

enum Sent {
    Done,
    /// The browser gave the subscription up.
    Gone,
    Later(String),
    Refused(String),
}

pub struct Push {
    store: Arc<Store>,
    client: OnceLock<Result<Client, String>>,
    /// What each phone last said: whether its app is on the screen, and when.
    open: watch::Sender<HashMap<String, (bool, Instant)>>,
    /// Tests put a fake service on this computer in their place.
    endpoint: fn(&str) -> Result<Url, String>,
    retries: [Duration; 2],
}

#[derive(Deserialize)]
struct Subscribe {
    subscription: PhoneSubscription,
}

#[derive(Deserialize)]
struct Open {
    open: bool,
}

fn client() -> Result<Client, String> {
    // The updater does the same, with the same provider, so the app builds only one. Rustls prefers
    // another for its post-quantum key exchange. It fails only when there already is one.
    #[expect(deprecated)]
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    Client::builder()
        .redirect(redirect::Policy::none())
        .timeout(TIMEOUT)
        .build()
        .map_err(|error| error.to_string())
}

impl Push {
    pub fn new(store: Arc<Store>) -> Arc<Self> {
        Arc::new(Self {
            store,
            client: OnceLock::new(),
            open: watch::Sender::default(),
            endpoint: webpush::endpoint,
            retries: RETRIES,
        })
    }

    /// A command from the phone `id`, which has shown both its keys.
    pub fn call(
        &self,
        id: &str,
        command: &str,
        input: serde_json::Value,
    ) -> Result<String, serde_json::Value> {
        fn read<T: for<'a> Deserialize<'a>>(input: serde_json::Value) -> Result<T, String> {
            serde_json::from_value(input).map_err(|error| error.to_string())
        }
        match command {
            "status" => {
                let status = PushStatus {
                    key: webpush::public_key(&self.store.push_key()?)?,
                    subscribed: self.store.subscription(id).is_some(),
                };
                return serde_json::to_string(&status).map_err(|error| error.to_string().into());
            }
            "subscribe" => {
                let Subscribe { subscription } = read(input)?;
                webpush::check(&subscription)?;
                self.store.subscribe(id, subscription)?;
            }
            "unsubscribe" => self.store.unsubscribe(id, None)?,
            "open" => {
                let Open { open } = read(input)?;
                self.open.send_modify(|phones| {
                    phones.insert(id.to_owned(), (open, Instant::now()));
                });
            }
            _ => return Err("Harness does not know this command.".into()),
        }
        Ok("null".into())
    }

    /// Returns at once.
    pub fn send(self: &Arc<Self>, mut message: PushMessage) {
        let since = Instant::now();
        if let Some((end, _)) = message.title.char_indices().nth(TITLE) {
            message.title.truncate(end);
            message.title.push('…');
        }
        for id in self.store.subscribed() {
            let push = Arc::clone(self);
            let message = message.clone();
            tauri::async_runtime::spawn(async move {
                if push.shows(&id, since).await {
                    return;
                }
                if let Err(error) = push.deliver(&id, &message).await {
                    harness_core::log::note(format!("notification to a phone failed: {error}"));
                }
            });
        }
    }

    /// Whether the phone had the app on its screen after `since`. A phone that was open just
    /// before may have been put away without a word, so this waits until it says something.
    async fn shows(&self, id: &str, since: Instant) -> bool {
        let mut changes = self.open.subscribe();
        loop {
            let last = changes.borrow_and_update().get(id).copied();
            match last {
                Some((true, at)) if at > since => return true,
                Some((true, at)) => {
                    let changed = tokio::time::timeout_at(at + OPEN, changes.changed()).await;
                    if !matches!(changed, Ok(Ok(()))) {
                        return false;
                    }
                }
                _ => return false,
            }
        }
    }

    async fn deliver(&self, id: &str, message: &PushMessage) -> Result<(), String> {
        let text = serde_json::to_vec(message).map_err(|error| error.to_string())?;
        let mut waits = self.retries.iter();
        loop {
            // It may have been removed or turned off while this waited.
            let Some(subscription) = self.store.subscription(id) else {
                return Ok(());
            };
            match self.post(&subscription, &text).await? {
                Sent::Done => return Ok(()),
                Sent::Gone => return self.store.unsubscribe(id, Some(&subscription)),
                Sent::Refused(reason) => return Err(reason),
                Sent::Later(reason) => match waits.next() {
                    Some(wait) => tokio::time::sleep(*wait).await,
                    None => return Err(reason),
                },
            }
        }
    }

    /// The address is a secret between the browser and this computer, so no error names it.
    async fn post(&self, to: &PhoneSubscription, text: &[u8]) -> Result<Sent, String> {
        let url = (self.endpoint)(&to.endpoint)?;
        let authorization = webpush::authorization(&self.store.push_key()?, &url, now())?;
        let body = webpush::encrypt(to, text)?;
        let client = self.client.get_or_init(client).as_ref()?;
        let request = client
            .post(url)
            .header(header::AUTHORIZATION, authorization)
            .header(header::CONTENT_ENCODING, "aes128gcm")
            .header(header::CONTENT_TYPE, "application/octet-stream")
            .header("TTL", KEEP_SECONDS)
            .header("Urgency", "high")
            .body(body);
        // Only the status matters, so nobody reads how much the answer holds.
        let status = match request.send().await {
            Ok(response) => response.status(),
            Err(error) => return Ok(Sent::Later(error.without_url().to_string())),
        };
        let reason = || format!("the push service answered {status}");
        Ok(match status {
            _ if status.is_success() => Sent::Done,
            StatusCode::NOT_FOUND | StatusCode::GONE => Sent::Gone,
            StatusCode::TOO_MANY_REQUESTS => Sent::Later(reason()),
            _ if status.is_server_error() => Sent::Later(reason()),
            _ => Sent::Refused(reason()),
        })
    }
}

#[cfg(test)]
#[path = "push_tests.rs"]
mod tests;
