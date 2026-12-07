#[derive(Debug, thiserror::Error)]
pub enum AcpError {
    #[error("could not start `{command}`: {source}")]
    Spawn {
        command: String,
        #[source]
        source: std::io::Error,
    },
    #[error("agent answered with error {code}: {message}")]
    Rpc { code: i64, message: String },
    #[error("agent connection closed; last stderr lines: {stderr_tail}")]
    Closed { stderr_tail: String },
    #[error("message from agent did not match the protocol: {0}")]
    Json(#[from] serde_json::Error),
    #[error("no provider named `{0}`")]
    UnknownProvider(String),
}
