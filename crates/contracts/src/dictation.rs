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
    /// What writes Swedish. TinyASR always writes English.
    pub swedish: SwedishEngine,
}

impl Default for DictationSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            language: DictationLanguage::default(),
            swedish: SwedishEngine::default(),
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

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum SwedishEngine {
    #[default]
    TinyAsr,
    /// Squad downloads the model. TinyASR shows the words until a phrase is over.
    KbWhisperSmall,
    /// The engine Referat installs, which uses the graphics card where it can.
    Referat,
}

impl SwedishEngine {
    pub const ALL: [(SwedishEngine, &'static str); 3] = [
        (SwedishEngine::TinyAsr, "TinyASR"),
        (SwedishEngine::KbWhisperSmall, "KB-Whisper small"),
        (SwedishEngine::Referat, "KB-Whisper from Referat"),
    ];
}
