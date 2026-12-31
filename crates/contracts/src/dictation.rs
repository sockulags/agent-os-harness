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
    /// Swedish goes to KB-Whisper where Referat has installed it. Otherwise TinyASR reads it.
    pub kb_whisper: bool,
}

impl Default for DictationSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            language: DictationLanguage::default(),
            kb_whisper: false,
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
