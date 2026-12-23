use super::*;

/// One `run_check` in a run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct CheckRun {
    pub name: String,
    pub command: String,
    /// The output file, relative to the project.
    pub log: String,
    /// None while it runs, or when it could not start.
    pub exit_code: Option<i32>,
    pub started_at: String,
}

/// `.agent-os/evidence/<run>/harness.json`: who worked on the run and which checks ran.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RunRecord {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub decisions: Option<Vec<RunDecision>>,
    pub run: String,
    pub main_provider: String,
    pub workers: Vec<WorkerStatus>,
    pub checks: Vec<CheckRun>,
}
