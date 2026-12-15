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
            "Follow playbooks/evidence-and-pr.md (read it with read_playbook). The run's folder is {}.{scope} Then run: node \"{}\" \"{}\". For a check that cannot run, use INCONCLUSIVE with missing explaining the obstacle and treatment.text pointing to the evidence. For an independent review use requires set to independent_review. Report the obstacle and stop without claiming completion.",
            folder.display(),
            script.display(),
            folder.display()
        )
    }
}
