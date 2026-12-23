//! Phone access on disk: whether it is on, and the paired phones. Only hashes of their keys are
//! kept, so the file does not let anyone in. It does hold what sends notifications to them.
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use harness_contracts::{PhoneSubscription, RemoteDevice};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const PORT: u16 = 47817;
const CODE_SECONDS: u64 = 600;
/// How stale a phone's last visit may get on disk.
const SEEN_SECONDS: u64 = 600;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Device {
    #[serde(flatten)]
    shown: RemoteDevice,
    key_hash: String,
    proof_hash: String,
    /// Set while the phone wants notifications. It goes when the phone is removed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    push: Option<PhoneSubscription>,
}

/// What a phone keeps. Cookies also reach other ports of the same computer name, so the key
/// alone runs nothing; the page keeps the proof in storage that belongs to this port only.
pub struct Keys {
    pub key: String,
    pub proof: String,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Saved {
    enabled: bool,
    port: Option<u16>,
    /// Set by hand to use another HTTPS proxy than Tailscale.
    address: Option<String>,
    devices: Vec<Device>,
    /// The private key that signs notifications. Only its public half leaves the computer.
    #[serde(skip_serializing_if = "Option::is_none")]
    push_key: Option<String>,
}

struct Code {
    hash: String,
    expires_at: u64,
}

pub struct Store {
    path: PathBuf,
    saved: Mutex<Saved>,
    code: Mutex<Option<Code>>,
}

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_secs())
}

fn hash(secret: &str) -> String {
    hex(&Sha256::digest(secret.as_bytes()))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn secret<const N: usize>() -> Result<String, String> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
    Ok(hex(&bytes))
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Store {
    /// A file that cannot be read keeps phone access off.
    pub fn open(path: PathBuf) -> (Self, Option<String>) {
        let (saved, problem) = match std::fs::read(&path) {
            Ok(bytes) => match serde_json::from_slice(&bytes) {
                Ok(saved) => (saved, None),
                Err(error) => (
                    Saved::default(),
                    Some(format!(
                        "Phone access is off. {} is not valid: {error}",
                        path.display()
                    )),
                ),
            },
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => (Saved::default(), None),
            Err(error) => (
                Saved::default(),
                Some(format!("Phone access is off. {}: {error}", path.display())),
            ),
        };
        let store = Self {
            path,
            saved: Mutex::new(saved),
            code: Mutex::new(None),
        };
        (store, problem)
    }

    /// Memory follows the disk, so a failed write changes nothing.
    fn change<T>(&self, edit: impl FnOnce(&mut Saved) -> T) -> Result<T, String> {
        let mut saved = lock(&self.saved);
        let mut next = saved.clone();
        let result = edit(&mut next);
        let bytes = serde_json::to_vec_pretty(&next).map_err(|error| error.to_string())?;
        harness_core::atomic::replace(&self.path, &bytes, true)
            .map_err(|error| format!("could not save {}: {error}", self.path.display()))?;
        *saved = next;
        Ok(result)
    }

    pub fn enabled(&self) -> bool {
        lock(&self.saved).enabled
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<(), String> {
        *lock(&self.code) = None;
        self.change(|saved| saved.enabled = enabled)
    }

    pub fn port(&self) -> u16 {
        lock(&self.saved).port.unwrap_or(PORT)
    }

    pub fn own_address(&self) -> Option<String> {
        lock(&self.saved).address.clone()
    }

    pub fn devices(&self) -> Vec<RemoteDevice> {
        let saved = lock(&self.saved);
        saved.devices.iter().map(|row| row.shown.clone()).collect()
    }

    pub fn forget(&self, id: &str) -> Result<(), String> {
        self.change(|saved| saved.devices.retain(|row| row.shown.id != id))
    }

    /// Replaces any earlier code.
    pub fn new_code(&self, now: u64) -> Result<(String, u64), String> {
        let code = secret::<16>()?;
        let expires_at = now + CODE_SECONDS;
        *lock(&self.code) = Some(Code {
            hash: hash(&code),
            expires_at,
        });
        Ok((code, expires_at))
    }

    /// Trades a code for the phone's own keys. The code works once.
    pub fn pair(&self, code: &str, name: &str, now: u64) -> Result<Keys, String> {
        if !self.enabled() {
            return Err("Phone access is off.".into());
        }
        let mut current = lock(&self.code);
        if !current
            .as_ref()
            .is_some_and(|known| now < known.expires_at && known.hash == hash(code))
        {
            return Err("This code is used or too old. Show a new one on the computer.".into());
        }
        let keys = Keys {
            key: secret::<32>()?,
            proof: secret::<32>()?,
        };
        let device = Device {
            shown: RemoteDevice {
                id: secret::<8>()?,
                name: name.to_owned(),
                paired_at: now,
                seen_at: now,
            },
            key_hash: hash(&keys.key),
            proof_hash: hash(&keys.proof),
            push: None,
        };
        self.change(|saved| saved.devices.push(device))?;
        *current = None;
        Ok(keys)
    }

    /// The id of the phone with this key, while access is on.
    pub fn device(&self, key: &str, now: u64) -> Option<String> {
        let wanted = hash(key);
        let (id, stale) = {
            let saved = lock(&self.saved);
            if !saved.enabled {
                return None;
            }
            let row = saved.devices.iter().find(|row| row.key_hash == wanted)?;
            let stale = now.saturating_sub(row.shown.seen_at) > SEEN_SECONDS;
            (row.shown.id.clone(), stale)
        };
        if stale {
            let seen = self.change(|saved| {
                for row in &mut saved.devices {
                    if row.shown.id == id {
                        row.shown.seen_at = now;
                    }
                }
            });
            if let Err(error) = seen {
                harness_core::log::note(error);
            }
        }
        Some(id)
    }

    pub fn proves(&self, id: &str, proof: &str) -> bool {
        let wanted = hash(proof);
        let saved = lock(&self.saved);
        saved.enabled
            && saved
                .devices
                .iter()
                .any(|row| row.shown.id == id && row.proof_hash == wanted)
    }

    pub fn allows(&self, id: &str) -> bool {
        let saved = lock(&self.saved);
        saved.enabled && saved.devices.iter().any(|row| row.shown.id == id)
    }

    /// The private key for notifications, made the first time a phone asks about them.
    pub fn push_key(&self) -> Result<String, String> {
        if let Some(key) = lock(&self.saved).push_key.clone() {
            return Ok(key);
        }
        self.change(|saved| {
            saved
                .push_key
                .get_or_insert_with(super::webpush::new_key)
                .clone()
        })
    }

    /// The phones that want notifications, while access is on.
    pub fn subscribed(&self) -> Vec<String> {
        let saved = lock(&self.saved);
        let wanting = saved.devices.iter().filter(|row| row.push.is_some());
        let ids = wanting.map(|row| row.shown.id.clone());
        if saved.enabled { ids.collect() } else { vec![] }
    }

    pub fn subscription(&self, id: &str) -> Option<PhoneSubscription> {
        let saved = lock(&self.saved);
        let row = saved.devices.iter().find(|row| row.shown.id == id)?;
        row.push.clone().filter(|_| saved.enabled)
    }

    /// A phone that paired again keeps its address, so an older pairing gives it up.
    pub fn subscribe(&self, id: &str, push: PhoneSubscription) -> Result<(), String> {
        if self.subscription(id).as_ref() == Some(&push) {
            return Ok(());
        }
        self.change(|saved| {
            for row in &mut saved.devices {
                if row.shown.id == id {
                    row.push = Some(push.clone());
                } else if row
                    .push
                    .as_ref()
                    .is_some_and(|old| old.endpoint == push.endpoint)
                {
                    row.push = None;
                }
            }
        })
    }

    /// With `only`, a newer subscription than that one stays.
    pub fn unsubscribe(&self, id: &str, only: Option<&PhoneSubscription>) -> Result<(), String> {
        self.change(|saved| {
            for row in &mut saved.devices {
                if row.shown.id == id && (only.is_none() || row.push.as_ref() == only) {
                    row.push = None;
                }
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store(dir: &tempfile::TempDir) -> Store {
        Store::open(dir.path().join("remote.json")).0
    }

    #[test]
    fn a_code_pairs_one_phone_once_and_only_in_time() {
        let dir = tempfile::tempdir().unwrap();
        let store = store(&dir);
        store.set_enabled(true).unwrap();
        assert!(store.pair("", "x", 0).is_err());
        let (late, until) = store.new_code(100).unwrap();
        assert!(store.pair(&late, "x", until).is_err());
        let (replaced, _) = store.new_code(100).unwrap();
        let (code, _) = store.new_code(100).unwrap();
        assert!(store.pair(&replaced, "x", 101).is_err());
        let key = store.pair(&code, "iPhone", 101).unwrap().key;
        assert!(store.pair(&code, "x", 102).is_err());
        assert_eq!(store.device(&key, 102), Some(store.devices()[0].id.clone()));
        assert_eq!(store.device("other", 102), None);
    }

    #[test]
    fn keys_survive_a_restart_as_hashes_and_end_when_forgotten_or_off() {
        let dir = tempfile::tempdir().unwrap();
        let first = store(&dir);
        first.set_enabled(true).unwrap();
        let (code, _) = first.new_code(1).unwrap();
        let Keys { key, proof } = first.pair(&code, "iPhone", 1).unwrap();
        let text = std::fs::read_to_string(dir.path().join("remote.json")).unwrap();
        assert!(!text.contains(&key) && !text.contains(&code) && !text.contains(&proof));

        let again = store(&dir);
        let id = again.device(&key, 2).unwrap();
        assert!(again.allows(&id) && again.proves(&id, &proof));
        assert!(!again.proves(&id, &key) && !again.proves("other", &proof));
        again.set_enabled(false).unwrap();
        assert!(!again.allows(&id) && again.device(&key, 2).is_none());
        again.set_enabled(true).unwrap();
        assert!(again.allows(&id));
        again.forget(&id).unwrap();
        assert!(!again.allows(&id) && store(&dir).device(&key, 2).is_none());
    }

    #[test]
    fn turning_access_off_ends_a_waiting_code() {
        let dir = tempfile::tempdir().unwrap();
        let store = store(&dir);
        store.set_enabled(true).unwrap();
        let (code, _) = store.new_code(1).unwrap();
        store.set_enabled(false).unwrap();
        assert!(store.pair(&code, "x", 2).is_err());
        store.set_enabled(true).unwrap();
        assert!(store.pair(&code, "x", 2).is_err());
    }

    #[test]
    fn a_broken_file_keeps_access_off() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("remote.json"), "{").unwrap();
        let (store, problem) = Store::open(dir.path().join("remote.json"));
        assert!(!store.enabled() && problem.is_some());
    }

    fn at(endpoint: &str) -> PhoneSubscription {
        PhoneSubscription {
            endpoint: endpoint.into(),
            p256dh: "k".into(),
            auth: "a".into(),
        }
    }

    #[test]
    fn a_subscription_lives_as_long_as_its_phone_and_its_address_has_one_owner() {
        let dir = tempfile::tempdir().unwrap();
        let first = store(&dir);
        first.set_enabled(true).unwrap();
        for _ in 0..2 {
            let (code, _) = first.new_code(1).unwrap();
            first.pair(&code, "iPhone", 1).unwrap();
        }
        let ids: Vec<_> = first.devices().into_iter().map(|row| row.id).collect();
        first.subscribe(&ids[0], at("one")).unwrap();
        first.subscribe(&ids[1], at("one")).unwrap();
        assert_eq!(first.subscribed(), [ids[1].clone()]);
        let key = first.push_key().unwrap();

        let again = store(&dir);
        assert_eq!(again.push_key().unwrap(), key);
        again.subscribe(&ids[1], at("two")).unwrap();
        // The answer about an old address came late.
        again.unsubscribe(&ids[1], Some(&at("one"))).unwrap();
        assert!(again.subscription(&ids[1]) == Some(at("two")));
        again.set_enabled(false).unwrap();
        assert!(again.subscribed().is_empty() && again.subscription(&ids[1]).is_none());
        again.set_enabled(true).unwrap();
        again.forget(&ids[1]).unwrap();
        assert!(again.subscribed().is_empty());
        let text = std::fs::read_to_string(dir.path().join("remote.json")).unwrap();
        assert!(!text.contains("two"));
        assert!(
            !serde_json::to_string(&again.devices())
                .unwrap()
                .contains(&key)
        );
    }

    #[test]
    fn a_file_from_before_notifications_still_opens() {
        let dir = tempfile::tempdir().unwrap();
        let old = r#"{"enabled":true,"devices":[{"id":"a","name":"iPhone","pairedAt":1,"seenAt":1,"keyHash":"k","proofHash":"p"}]}"#;
        std::fs::write(dir.path().join("remote.json"), old).unwrap();
        let (store, problem) = Store::open(dir.path().join("remote.json"));
        assert!(problem.is_none() && store.allows("a") && store.subscribed().is_empty());
    }
}
