use super::*;

/// What Think aloud knows about the app when the user says something.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThinkContext {
    pub threads: Vec<ThinkThread>,
    /// The thread on screen.
    pub open: Option<String>,
    /// Thread ids of the latest search, in the order shown.
    pub found: Vec<String>,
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
}

/// Something Think aloud may do. Nothing here reaches an agent without the user.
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
    /// A message for the user to send. Without a thread it is for a new one.
    Draft {
        thread: Option<String>,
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
