use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SetQuestion {
    pub question: String,
    pub options: Vec<String>,
    pub recommended: Option<String>,
}

/// Several questions on one card. The user goes through them and answers them together.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct QuestionSet {
    /// The worker that asks. The main agent asks in its own thread without a name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub from: Option<String>,
    pub questions: Vec<SetQuestion>,
}
