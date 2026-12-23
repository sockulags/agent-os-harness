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
