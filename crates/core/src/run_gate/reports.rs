use super::*;

// The beta reserves .agent-os/evidence for the main checkout. Its explicit
// folder mode lets Harness keep each linked thread's artifacts in that thread.
const LINKED: &str = ".harness/evidence";

impl Snapshot {
    pub(super) fn latest_change(&self) -> Result<u64, String> {
        if self.commit.is_none() {
            return Ok(self.newest);
        }
        // A verification run can start after a switch to an already clean revision.
        let time = git(&self.root, &["rev-parse", "--git-path", "logs/HEAD"])
            .and_then(|log| mtime_ms(&self.root.join(log.trim_end())))
            .ok_or("Checkout time unavailable. Verify in a checkout with a HEAD reflog.")?;
        Ok(self.newest.max(time))
    }
}

pub(crate) fn evidence_dir(project: &Path) -> &'static str {
    for root in project.ancestors() {
        let marker = root.join(".git");
        if marker.is_dir() {
            break;
        }
        if marker.is_file() {
            if let Ok(contents) = std::fs::read_to_string(marker)
                && let Some(path) = contents.trim().strip_prefix("gitdir:")
                && root.join(path.trim()).join("commondir").is_file()
            {
                return LINKED;
            }
            break;
        }
    }
    EVIDENCE
}

impl RunGate {
    pub(super) fn check_scope(&self, data: &Value, has_tree: bool) -> Result<(), String> {
        if evidence_dir(&self.project) != LINKED {
            return Ok(());
        }
        let code = data["code"].as_str().map(Path::new);
        if !code.is_some_and(|path| {
            path.is_absolute() && path.canonicalize().ok().as_ref() == Some(&self.project)
        }) {
            return Err(
                "Set code in evidence.json to the absolute path of this linked checkout.".into(),
            );
        }
        if !has_tree {
            return Err("Cannot verify Git for this linked checkout.".into());
        }
        Ok(())
    }

    pub(super) fn how_to_report(&self) -> String {
        let folder = self
            .evidence()
            .join(self.state.run.as_deref().unwrap_or("<run>"));
        let script = self
            .config
            .work_skill
            .join("../../scripts/evidence-report.mjs");
        let scope = if evidence_dir(&self.project) == LINKED {
            let code = Value::String(
                self.project
                    .to_string_lossy()
                    .replace('\\', "/")
                    .trim_start_matches("//?/")
                    .to_owned(),
            );
            format!(
                " In evidence.json include \"code\": {code}. Use this explicit folder for all artifacts and the report. A bare run name selects the main checkout."
            )
        } else {
            String::new()
        };
        format!(
            "Follow playbooks/evidence-and-pr.md (read it with read_playbook). The run's folder is {}.{scope} Then run: node \"{}\" \"{}\". Follow the selected Work skill for evidence and review. For INCONCLUSIVE describe the obstacle in missing. For an independent review use requires set to independent_review. Report the obstacle and stop without claiming completion.",
            folder.display(),
            script.display(),
            folder.display()
        )
    }
}

fn delivery_receipt(summary: &str) -> Option<bool> {
    let mut lines = summary.lines();
    lines.find(|line| *line == "Execution receipts")?;
    let receipt = lines.next()?;
    match receipt {
        "- Delivery: READY" => Some(true),
        "- Delivery: BLOCKED" => Some(false),
        _ => None,
    }
}

impl RunGate {
    /// Report freshness alone says nothing about a failed or missing check.
    pub(super) fn validate_report(
        &self,
        run: &str,
        tree: Option<Snapshot>,
    ) -> Result<Option<RunBlock>, String> {
        let local = tree.as_ref().map(|tree| tree.stamp.clone());
        let mut blocked = None;
        let folder = self.folder(run);
        let summary = crate::review::read_evidence(&self.project, run, "summary.md")?;
        let report = crate::review::read_evidence(&self.project, run, "evidence.json")?;
        let has_tree = tree.is_some();
        let mut newest = self.state.last_change_ms.unwrap_or(0);
        if let Some(tree) = tree {
            newest = newest.max(check_snapshot(
                &tree,
                self.state.base_commit.as_deref(),
                &summary,
            )?);
        } else if self.state.opened_stamp.is_some() || self.state.begun_stamp.is_some() {
            return Err(
                "Cannot verify the original Git checkout. Restore access and rerun the checks."
                    .into(),
            );
        }
        let data: Value = serde_json::from_str(&report)
            .map_err(|error| format!("Cannot read evidence.json: {error}"))?;
        let claims = data["claims"]
            .as_array()
            .filter(|claims| !claims.is_empty())
            .ok_or("Record at least one claim in evidence.json.")?;
        let review_scope = ReviewScope::completed(&self.project, &self.state, claims, local);
        if let Some(tree) = review_scope
            .as_ref()
            .and_then(|scope| scope.external_tree.as_ref())
        {
            newest = newest.max(tree.latest_change()?);
        }
        let code = newest;
        if let Some(last) = self.state.decisions.as_deref().and_then(|d| d.last()) {
            newest = newest.max(last.at_ms);
        }
        let written = mtime_ms(&folder.join("summary.md")).ok_or("Missing summary.md.")?;
        let supplied = mtime_ms(&folder.join("evidence.json")).ok_or("Missing evidence.json.")?;
        if summary.trim().is_empty() || written < newest.max(supplied) {
            return Err("The summary is empty or older than the code or evidence.".into());
        }
        self.check_scope(&data, has_tree)?;
        self.check_revision(&data, &summary)?;
        if let Some(video) = data["video"]["file"].as_str()
            && !current_artifact(&folder, video, newest, written, false)
        {
            return Err("The video needs to be a current, nonempty file captured inside this run before writing the summary.".into());
        }
        let receipt = delivery_receipt(&summary);
        let goal = goal::Goal::read(&self.state);
        let present = |value: &Value| value.as_str().is_some_and(|text| !text.trim().is_empty());
        for (index, claim) in claims.iter().enumerate() {
            let number = index + 1;
            let incomplete = obstacle(claim, number);
            let inconclusive = incomplete.is_some();
            if let Some(block) = incomplete {
                if blocked.is_none() || !block.needs_review {
                    blocked = Some(block);
                }
            } else if receipt == Some(false) && claim["verdict"] == "NOT VERIFIED" {
                blocked = Some(blocker(
                    format!("Agent OS could not verify claim {number}."),
                    false,
                ));
            } else if claim["verdict"] != "VERIFIED" {
                return Err(format!(
                    "Claim {number} is not verified. Resolve the cause or report what blocked the check."
                ));
            }
            if !present(&claim["claim"]) || (!inconclusive && !present(&claim["check"])) {
                return Err(format!(
                    "Claim {number} needs the expected behavior and the check that ran."
                ));
            }
            let newest = goal
                .as_ref()
                .map_or(newest, |g| g.since(claim, code, newest));
            for side in ["baseline", "treatment"] {
                let mut found = false;
                for kind in ["image", "text"] {
                    if let Some(path) = claim[side][kind].as_str() {
                        let valid =
                            current_artifact(&folder, path, newest, written, side == "baseline");
                        if !valid {
                            return Err(format!(
                                "Claim {number} needs a current, nonempty {side} artifact inside this run. Capture the treatment after the edit and before writing the summary."
                            ));
                        }
                        found = true;
                    }
                }
                if !inconclusive && side == "treatment" && !found {
                    return Err(format!(
                        "Claim {number} needs treatment.text or treatment.image."
                    ));
                }
            }
        }
        if blocked.is_some() {
            return Ok(blocked);
        }
        if let Some(goal) = &goal {
            goal.coverage(claims)?;
        }
        // Consume the verdict written by Agent OS. A blocked report can explain
        // a stop, never approve a change. Older plugins have no delivery receipt.
        let review = &data["review"];

        if receipt == Some(false)
            || matches!(
                review["decision"].as_str(),
                Some("BLOCKED" | "CHANGES_REQUESTED")
            )
            || review["status"] == "BLOCKED"
        {
            return Ok(Some(blocker(
                review["result"]
                    .as_str()
                    .unwrap_or("Agent OS blocked delivery.")
                    .to_owned(),
                review["mode"] == "independent",
            )));
        }
        if receipt == Some(true) && review["decision"] != "APPROVED" {
            return Err(
                "The delivery receipt and review decision disagree. Rebuild the Agent OS report."
                    .into(),
            );
        }
        let independent = claims.iter().any(review_claim)
            || self.state.decisions.is_some()
            || self.run_rules()
            || self.state.stages.iter().any(|stage| {
                matches!(
                    stage.as_str(),
                    "initiative" | "multi-unit-plan" | "deliver-units"
                )
            });
        if (independent || self.state.reviewer_started || review["mode"] == "independent")
            && review_scope.is_none()
        {
            return Ok(Some(blocker("An independent reviewer must check the current changes before this run can finish.".into(), true)));
        }
        if !present(&review["result"]) {
            return Err("Record the risk checked and the finding in review.result.".into());
        }
        match review["mode"].as_str() {
            Some("independent") if self.state.reviewer_completed == Some(true) => Ok(None),
            Some("self") if !independent && !self.state.reviewer_started => Ok(None),
            Some("independent") | Some("self") => Err("Wait for a reviewer to return a report and record its finding with review.mode set to independent.".into()),
            _ => Err("Set review.mode to self or independent.".into()),
        }
    }
}
