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
    /// Referat's engine on an Nvidia graphics card, installed by either app for both.
    KbWhisperLarge,
}

impl SwedishEngine {
    pub const ALL: [(SwedishEngine, &'static str); 3] = [
        (SwedishEngine::TinyAsr, "TinyASR"),
        (SwedishEngine::KbWhisperSmall, "KB-Whisper small"),
        (SwedishEngine::KbWhisperLarge, "KB-Whisper large"),
    ];
}

/// Whether KB-Whisper large, the engine and the model, is on this computer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum LargeSpeech {
    Installed,
    Missing,
    /// There is no Nvidia graphics card, or its driver is missing.
    Unsupported,
}

/// How far the installation of KB-Whisper large has come.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum LargeSpeechStep {
    Engine { percent: u8 },
    Unpacking,
    Model { percent: u8 },
}
