use super::*;

/// What the Phone section in Settings shows.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RemoteStatus {
    pub enabled: bool,
    /// The HTTPS address phones use, once it is published.
    pub address: Option<String>,
    /// Why there is no address yet. Harness keeps trying.
    pub problem: Option<String>,
    /// A page where the user can fix the problem.
    pub help: Option<String>,
    /// What may end phone access while nobody is at the computer.
    pub warnings: Vec<String>,
    pub devices: Vec<RemoteDevice>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RemoteDevice {
    pub id: String,
    pub name: String,
    /// Unix seconds.
    #[ts(type = "number")]
    pub paired_at: u64,
    /// Unix seconds.
    #[ts(type = "number")]
    pub seen_at: u64,
}

/// A code that pairs one phone, once.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct PairingCode {
    pub url: String,
    /// The address as an SVG QR code.
    pub qr: String,
    /// Unix seconds.
    #[ts(type = "number")]
    pub expires_at: u64,
}

/// What a phone needs to turn its notifications on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct PushStatus {
    /// The computer's public key, which the browser ties its subscription to.
    pub key: String,
    /// The computer sends notifications to this phone.
    pub subscribed: bool,
}

/// Where a browser takes its notifications, and the keys only it can read them with.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct PhoneSubscription {
    pub endpoint: String,
    pub p256dh: String,
    pub auth: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum PushKind {
    /// A question waits for an answer.
    Answer,
    Problem,
    Finished,
    /// Nothing has happened for a while.
    Quiet,
}

/// All that a notification on a phone carries. It never holds prompts, replies or code.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct PushMessage {
    pub title: String,
    pub kind: PushKind,
    /// The thread to open, if it is about one.
    pub thread: Option<String>,
}
