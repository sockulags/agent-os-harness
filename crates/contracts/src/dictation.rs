use super::*;

/// The `dictation` settings section (spec 103): the microphone in the message field.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(default, rename_all = "camelCase")]
pub struct DictationSettings {
    /// Shows the microphone in the message field.
    pub enabled: bool,
    /// The language the user speaks. The model hears the wrong words when it has to guess.
    pub language: DictationLanguage,
    /// Swedish goes to TinyASR too. Otherwise Referat's KB-Whisper reads it where it is installed.
    pub always_tiny_asr: bool,
}

impl Default for DictationSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            language: DictationLanguage::default(),
            always_tiny_asr: false,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum DictationLanguage {
    #[default]
    Sv,
    En,
}

impl DictationLanguage {
    pub const ALL: [DictationLanguage; 2] = [DictationLanguage::Sv, DictationLanguage::En];
}
