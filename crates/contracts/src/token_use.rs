use super::*;

/// Tokens that finished turns used in one period, as the providers counted them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct TokenCount {
    /// Input without the text the provider read from or wrote to its cache.
    #[ts(type = "number")]
    pub input: u64,
    #[ts(type = "number")]
    pub output: u64,
    /// Every finished turn, also those without a count.
    pub turns: u32,
    /// Turns whose provider gave no numbers.
    pub unreported: u32,
    /// Turns whose adapter gave numbers that Harness does not know to be for one turn.
    pub unclear: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ModelTokens {
    /// The model's name as the provider gave it, when it gave one.
    pub model: Option<String>,
    pub today: TokenCount,
    /// Today and the six days before it.
    pub week: TokenCount,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProviderTokens {
    pub provider: String,
    /// The most used first.
    pub models: Vec<ModelTokens>,
}

/// One thread with its workers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThreadTokens {
    pub id: String,
    /// None for a deleted thread, or when the thread cannot be read.
    pub title: Option<String>,
    pub deleted: bool,
    pub week: TokenCount,
}

/// What Harness's own turns used, for the Providers page.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct TokenSummary {
    pub providers: Vec<ProviderTokens>,
    /// The threads that used the most in the last seven days, the largest first.
    pub threads: Vec<ThreadTokens>,
    /// Damaged lines left out.
    pub skipped: u32,
}
