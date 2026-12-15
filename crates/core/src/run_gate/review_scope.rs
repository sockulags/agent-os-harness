use super::*;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};

pub(crate) struct ReviewScope {
    pub(crate) description: String,
    pub(crate) stamp: String,
    pub(crate) checkout: PathBuf,
}

fn claims(project: &Path, state: &RunState) -> Option<Vec<Value>> {
    let report =
        crate::review::read_evidence(project, state.run.as_ref()?, "evidence.json").ok()?;
    let data: Value = serde_json::from_str(&report).ok()?;
    data["claims"].as_array().cloned()
}

pub(super) fn other_block(project: &Path, state: &RunState) -> Option<RunBlock> {
    claims(project, state)?
        .iter()
        .enumerate()
        .find_map(|(i, claim)| obstacle(claim, i + 1).filter(|block| !block.needs_review))
}

fn review_contents(project: &Path) -> Result<String, String> {
    let invalid = "Cannot read the files under review.";
    let top = git(project, &["rev-parse", "--show-toplevel"]).ok_or(invalid)?;
    let mut digest = Sha256::new();
    for file in changed_files(Path::new(top.trim_end())).ok_or(invalid)? {
        let path = file.as_os_str().as_encoded_bytes();
        digest.update(path.len().to_le_bytes());
        digest.update(path);
        match file.symlink_metadata() {
            Ok(meta) if meta.is_file() => {
                use std::io::BufRead;
                let file = std::fs::File::open(&file).map_err(|_| invalid)?;
                let mut input = std::io::BufReader::new(file);
                let mut content = Sha256::new();
                loop {
                    let bytes = input.fill_buf().map_err(|_| invalid)?;
                    let len = bytes.len();
                    if len == 0 {
                        break;
                    }
                    content.update(bytes);
                    input.consume(len);
                }
                digest.update(b"file");
                digest.update(content.finalize());
            }
            Ok(meta) if meta.is_symlink() => {
                let target = file.read_link().map_err(|_| invalid)?;
                digest.update(b"link");
                digest.update(Sha256::digest(target.as_os_str().as_encoded_bytes()));
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => digest.update(b"deleted"),
            _ => return Err(invalid.into()),
        }
    }
    Ok(URL_SAFE_NO_PAD.encode(digest.finalize()))
}

impl ReviewScope {
    pub(crate) fn read(project: &Path, state: &RunState) -> Result<Self, String> {
        let claims = claims(project, state).unwrap_or_default();
        Self::from_claims(project, state, &claims, tree_stamp(project))
    }

    pub(super) fn from_claims(
        project: &Path,
        state: &RunState,
        claims: &[Value],
        local: Option<String>,
    ) -> Result<Self, String> {
        let mut description = String::new();
        let mut identity = Vec::new();
        let mut checkout = None;
        for claim in claims.iter().filter(|claim| review_claim(claim)) {
            let check = claim["check"].as_str().unwrap_or_default();
            identity.push((claim["claim"].clone(), check));
            description.push_str(&format!("{} {}\n", claim["claim"], check));
            for path in check
                .lines()
                .filter_map(|line| line.trim().strip_prefix("Worktree:"))
            {
                let path = Path::new(path.trim());
                let invalid = "The review needs one registered Git worktree for this project.";
                if !path.is_absolute() {
                    return Err(invalid.into());
                }
                let requested = path.canonicalize().map_err(|_| invalid)?;
                let list =
                    git(project, &["worktree", "list", "--porcelain", "-z"]).ok_or(invalid)?;
                let target = list
                    .split('\0')
                    .filter_map(|line| line.strip_prefix("worktree "))
                    .map(PathBuf::from)
                    .find(|candidate| candidate.canonicalize().is_ok_and(|p| p == requested))
                    .ok_or(invalid)?;
                if checkout
                    .as_ref()
                    .is_some_and(|previous| previous != &target)
                {
                    return Err(invalid.into());
                }
                checkout = Some(target);
            }
        }
        let contents = local
            .as_ref()
            .map(|_| review_contents(project))
            .transpose()?;
        let local = local.or_else(|| state.last_change_ms.map(|ms| format!("edit-{ms}")));
        let external = match &checkout {
            Some(path) => Some((
                tree_stamp(path).ok_or("Cannot read the review worktree.")?,
                review_contents(path)?,
            )),
            None => None,
        };
        // Verdict, missing reason and treatment change when the lead records the result.
        let key = serde_json::to_vec(&(
            local,
            contents,
            external,
            state.plan_revision,
            &state.acceptance,
            identity,
        ))
        .map_err(|e| e.to_string())?;
        Ok(Self {
            description,
            stamp: format!("scope-{}", URL_SAFE_NO_PAD.encode(Sha256::digest(key))),
            checkout: checkout.unwrap_or_else(|| project.to_owned()),
        })
    }

    pub(crate) fn stale(project: &Path, state: &RunState) -> bool {
        state
            .review_stamp
            .as_ref()
            .map_or(state.reviewer_started, |stamp| {
                !Self::read(project, state).is_ok_and(|scope| scope.stamp == *stamp)
            })
    }
}

impl RunGate {
    /// A reviewer worker started in this run.
    pub fn reviewer_started(&mut self) {
        let stamp = ReviewScope::read(&self.project, &self.state)
            .map(|scope| scope.stamp)
            .unwrap_or_default();
        self.begin_review(stamp);
    }

    fn begin_review(&mut self, stamp: String) {
        self.state.review_stamp = Some(stamp);
        self.state.reviewer_started = true;
        self.state.reviewer_completed = None;
        self.state.review_worker = None;
    }
}

impl RunHub {
    pub fn reviewer_started(&self) {
        let mut gate = self.0.lock();
        // Only a new scoped review can replace an assigned reviewer.
        if gate.state.review_worker.is_none() {
            gate.reviewer_started();
        }
    }

    pub(crate) fn record_review(&self, id: &str, report: &str) {
        let mut gate = self.0.lock();
        gate.state.reviewer_started = true;
        gate.state.review_worker = Some(id.to_owned());
        let action = crate::review::action(report);
        gate.state.reviewer_completed = Some(action != crate::review::ReviewAction::Unclassified);
        gate.state.review_requires_changes = Some(action == crate::review::ReviewAction::Fix);
    }

    pub(crate) fn sync_review(&self, workers: &crate::workers::Workers) {
        let current = self.state();
        if !current.reviewer_started {
            return;
        }
        let workers = workers.all();
        let reviewers = workers.iter().filter(|w| {
            w.role == harness_contracts::Role::Reviewer
                && current.review_worker.as_ref().is_none_or(|id| id == &w.id)
        });
        let running = reviewers.clone().any(|w| !w.state.finished());
        if let Some(last) =
            reviewers.max_by_key(|w| w.id.trim_start_matches('w').parse::<u64>().unwrap_or(0))
        {
            if !running
                && last.state == harness_contracts::WorkerState::Done
                && let Some(report) = last.report.as_deref().filter(|s| !s.trim().is_empty())
            {
                self.record_review(&last.id, report);
            } else {
                let mut gate = self.0.lock();
                gate.state.review_worker = Some(last.id.clone());
                gate.state.reviewer_completed = Some(false);
            }
        }
    }

    pub(crate) fn review_ready(&self) -> bool {
        let gate = self.0.lock();
        let state = &gate.state;
        state.phase == RunPhase::Begun
            && !gate.awaiting_lucas
            && !state.paused
            && state.interrupted != Some(true)
            && state.user_paused != Some(true)
            && !closing(state)
            && other_block(&gate.project, state).is_none()
    }

    pub(crate) fn started_scope(&self, stamp: String) {
        let mut gate = self.0.lock();
        gate.begin_review(stamp);
    }
}
