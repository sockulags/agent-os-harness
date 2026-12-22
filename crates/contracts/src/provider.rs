use super::*;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct UsageWindow {
    pub scope: Option<String>,
    pub minutes: u32,
    pub used_percent: Option<f64>,
    #[ts(type = "number | null")]
    pub resets_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UsageAmount {
    pub currency: String,
    pub amount: String,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct AccountUsage {
    pub plan: Option<String>,
    #[ts(type = "number")]
    pub checked_at: i64,
    pub windows: Vec<UsageWindow>,
    pub credit_balance: Option<String>,
    pub credits_used: Option<f64>,
    pub extra_spend: Option<UsageAmount>,
    pub billed: Option<UsageAmount>,
}

/// The last account usage Harness read for one provider, for the Providers page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProviderUsage {
    pub provider: String,
    /// Whether Harness knows how to ask this provider's account for usage.
    pub supported: bool,
    /// What the provider's own account reported the last time a read succeeded.
    pub account: Option<AccountUsage>,
    /// Why the last read failed, or that the provider reports no usage.
    pub problem: Option<String>,
    /// When the last read finished, in Unix seconds, whether it succeeded or not.
    #[ts(type = "number")]
    pub read_at: i64,
}

/// How to start one provider's ACP agent. Only the command line is provider specific.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProviderDefinition {
    pub id: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    /// Shown when the agent says it is not signed in.
    #[serde(default)]
    pub login_hint: Option<String>,
}
