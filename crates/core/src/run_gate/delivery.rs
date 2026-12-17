use super::*;

/// A presentation event in this user turn, never evidence of verified code.
#[derive(Default)]
pub(super) struct Delivery {
    pub(super) shown: bool,
}

impl RunHub {
    pub(crate) fn observe_delivery(&self, event: &ThreadEvent) {
        match event {
            ThreadEvent::Render { .. } => self.0.lock().delivery.shown = true,
            ThreadEvent::Media { groups } => {
                let mut gate = self.0.lock();
                if groups
                    .iter()
                    .flat_map(|group| &group.files)
                    .any(|file| gate.output(Path::new(&file.path), false))
                {
                    gate.delivery.shown = true;
                }
            }
            _ => {}
        }
    }
}

fn outside_git(path: &Path) -> bool {
    path.ancestors().all(|dir| {
        dir.file_name()
            .is_none_or(|name| !name.eq_ignore_ascii_case(".git"))
            && matches!(dir.join(".git").try_exists(), Ok(false))
    })
}

impl RunGate {
    // Outputs inside a checkout, edits to existing project files and mixed batches
    // retain normal change checks. The provider's permission check still runs.
    fn output(&self, path: &Path, creating: bool) -> bool {
        let path = self.project.join(path);
        if path.starts_with(&self.project) && !path.starts_with(self.project.join("outputs")) {
            return false;
        }
        if path.components().any(|c| matches!(c, Component::ParentDir))
            || (creating && (path.is_symlink() || !matches!(path.try_exists(), Ok(false))))
        {
            return false;
        }
        let target = real(&path);
        let Some(parent) = target.parent() else {
            return false;
        };
        if !outside_git(parent) || target.starts_with(self.evidence()) {
            return false;
        }
        if target.starts_with(&self.project) && !target.starts_with(self.project.join("outputs")) {
            return false;
        }
        let ext = target
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or_default();
        matches!(
            ext.to_ascii_lowercase().as_str(),
            "html"
                | "htm"
                | "svg"
                | "png"
                | "jpg"
                | "jpeg"
                | "webp"
                | "gif"
                | "pdf"
                | "md"
                | "txt"
                | "csv"
                | "docx"
                | "pptx"
                | "xlsx"
                | "mp4"
                | "webm"
                | "tsv"
                | "zip"
                | "mp3"
                | "wav"
                | "m4a"
                | "ogg"
                | "mov"
                | "markdown"
        )
    }

    pub(super) fn standalone_write(&self, paths: &[PathBuf]) -> bool {
        !paths.is_empty() && paths.iter().all(|path| self.output(path, true))
    }

    /// A superfluous evidence file for a presentation must not turn it into a
    /// code task. Never use presentation to clear an existing review or goal.
    pub(super) fn direct_delivery(&self) -> bool {
        let state = &self.state;
        if !self.delivery.shown
            || state.blocked.is_some()
            || state.reviewer_started
            || state.last_change_ms.is_some()
            || state.decisions.is_some()
            || state.quality_issue.is_some()
            || self.unfinished_plan()
            || state.stages.iter().any(|s| {
                matches!(
                    s.as_str(),
                    "initiative" | "multi-unit-plan" | "deliver-units"
                )
            })
        {
            return false;
        }
        let Some(run) = &state.run else { return true };
        crate::review::read_evidence(&self.project, run, "evidence.json")
            .ok()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .is_some_and(|report| {
                report.get("code").is_none()
                    && report["claims"].as_array().is_some_and(|claims| {
                        !claims.is_empty()
                            && claims.iter().all(|claim| {
                                !review_claim(claim)
                                    && !claim["check"].as_str().is_some_and(|check| {
                                        check
                                            .lines()
                                            .any(|line| line.trim().starts_with("Worktree:"))
                                    })
                            })
                    })
            })
    }
}
