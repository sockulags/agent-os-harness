use super::*;

#[derive(Debug, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct UsageWindow {
    pub scope: Option<String>,
    pub minutes: u32,
    pub used_percent: Option<f64>,
    #[ts(type = "number | null")]
    pub resets_at: Option<i64>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UsageAmount {
    pub currency: String,
    pub amount: String,
}

#[derive(Debug, Default, Serialize, Deserialize, TS)]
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
