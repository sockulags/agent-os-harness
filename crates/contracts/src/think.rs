use super::*;

/// What Hands-free knows about the app when the user says something.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThinkContext {
    pub threads: Vec<ThinkThread>,
    /// The thread on screen.
    pub open: Option<String>,
    /// Thread ids of the latest search, in the order shown.
    pub found: Vec<String>,
    /// Project folders of earlier threads, newest first.
    #[serde(default)]
    pub folders: Vec<String>,
    /// Notes already collected. A new conversation starts from them.
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThinkThread {
    pub id: String,
    pub title: String,
    pub status: ThreadStatus,
    #[serde(default)]
    pub folder: Option<String>,
}

/// Something Hands-free may do. The window sends a draft by itself only where the user's
/// permissions allow it, and shows it first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase", tag = "do")]
pub enum ThinkAction {
    Search {
        words: String,
    },
    Open {
        thread: String,
    },
    /// A message to an agent. Without a thread it is for a new one, in `folder`.
    Draft {
        thread: Option<String>,
        #[serde(default)]
        folder: Option<String>,
        text: String,
    },
    /// Show the threads that wait for the user.
    Waiting,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThinkReply {
    pub notes: Vec<String>,
    pub actions: Vec<ThinkAction>,
    /// Empty while the user only thinks.
    pub reply: String,
}

/// What the speech engine reports while the microphone is on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum SpeechEvent {
    /// The model is loading. Audio is kept meanwhile.
    Loading,
    Ready,
    /// Someone began or stopped talking. Every beginning is followed by one `Sentence`, in order.
    /// A beginning without a stop before it goes on with the same utterance.
    Voice {
        on: bool,
    },
    /// The words so far. They may still change.
    Partial {
        text: String,
    },
    /// What was said between two pauses. Empty when it was only noise.
    Sentence {
        text: String,
    },
    /// The last words are in.
    Stopped,
    Failed {
        message: String,
    },
}
