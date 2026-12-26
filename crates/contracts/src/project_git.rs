use super::*;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProjectPull {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub verification: Option<LocalVerification>,
    pub number: u32,
    pub title: String,
    pub base: String,
    pub fork: bool,
    pub branch: String,
    pub head: String,
    pub body: String,
    pub blocked: Option<String>,
    pub depends_on: Option<u32>,
    pub issues: Vec<u32>,
    pub checks: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProjectGit {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub assigned_issues: Option<Vec<IssueHit>>,
    pub repository: String,
    pub branch: String,
    pub pulls: Vec<ProjectPull>,
}

/// A project's repository and its open pull requests.
#[derive(Debug, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryPulls {
    /// Its name in the project.
    pub name: String,
    pub path: String,
    /// `owner/name`, with the host before it when that is not github.com.
    pub repository: String,
    pub pulls: Vec<OpenPull>,
    /// Why GitHub gave no answer.
    pub problem: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct OpenPull {
    pub number: u32,
    pub title: String,
    /// What stands between it and a merge.
    pub blocked: Option<String>,
    pub url: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProjectIssue {
    pub number: u32,
    pub title: String,
    pub body: String,
    pub comments: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ReviewedPull {
    pub repository: String,
    pub number: u32,
    pub head: String,
    pub base: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct LocalVerification {
    pub revision: String,
    pub current: bool,
    pub files: Vec<MediaFile>,
    pub claims: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct IssueHit {
    pub number: u32,
    pub title: String,
}
