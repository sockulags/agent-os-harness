use super::*;

// Only review may fall back. Select one directory for the report and all its artifacts.
pub(super) fn review_dir(project: &Path, run: &str, state: &RunState) -> &'static str {
    let current = evidence_dir(project);
    if state.phase == harness_contracts::RunPhase::Ended
        && current != crate::run_gate::EVIDENCE
        && valid_run(run)
        && matches!(project.join(current).join(run).symlink_metadata(), Err(e) if e.kind() == std::io::ErrorKind::NotFound)
    {
        return crate::run_gate::EVIDENCE;
    }
    current
}

fn report(review: &mut ThreadReview, value: &Value) {
    for item in value["claims"].as_array().into_iter().flatten() {
        let Some(claim) = item["claim"].as_str() else {
            continue;
        };
        let artifacts = ["baseline", "treatment"]
            .iter()
            .flat_map(|&side| {
                ["image", "text"].iter().filter_map(move |&kind| {
                    item[side][kind].as_str().map(|path| ReviewArtifact {
                        path: path.to_owned(),
                        side: if side == "baseline" {
                            EvidenceSide::Before
                        } else {
                            EvidenceSide::After
                        },
                    })
                })
            })
            .collect();
        review.claims.push(ReviewClaim {
            claim: claim.into(),
            verdict: item["verdict"].as_str().unwrap_or("INCONCLUSIVE").into(),
            check: item["check"]
                .as_str()
                .or_else(|| item["missing"].as_str())
                .unwrap_or_default()
                .into(),
            artifacts,
        });
    }
    for entry in value["decisions"].as_array().into_iter().flatten() {
        if let Some(decision) = entry["decision"].as_str() {
            let reason = entry["reason"].as_str().unwrap_or_default();
            review
                .decisions
                .push(format!("{decision} {reason}").trim().to_owned());
        }
    }
    if let Some(result) = value["review"]["result"].as_str() {
        let mode = value["review"]["mode"].as_str().unwrap_or("unspecified");
        review
            .reviews
            .push(format!("Reported review ({mode}): {result}"));
    }
    if let Some(summary) = value["summary"].as_str() {
        review.summary = Some(summary.to_owned());
    }
}

pub(super) fn evidence(project: &Path, folder: &str, run: &str, review: &mut ThreadReview) {
    if !valid_run(run) {
        review
            .warnings
            .push("Cannot read evidence for an invalid run id.".into());
        return;
    }
    let dir = project.join(folder).join(run);
    if dir.join("evidence.json").exists() {
        match read_report(project, folder, run, "evidence.json")
            .and_then(|json| serde_json::from_str(&json).map_err(|e| format!("evidence.json: {e}")))
        {
            Ok(value) => report(review, &value),
            Err(error) => review.warnings.push(error),
        }
    }
    if dir.join("summary.md").exists() {
        match read_report(project, folder, run, "summary.md") {
            Ok(text) => review.summary = Some(text),
            Err(error) => review.warnings.push(error),
        }
    }
    if dir.join("harness.json").exists() {
        match read_report(project, folder, run, "harness.json").and_then(|json| {
            serde_json::from_str::<RunRecord>(&json).map_err(|e| format!("harness.json: {e}"))
        }) {
            Ok(record) if record.run == run => {
                let prefix = format!("{folder}/{run}/");
                for check in record.checks {
                    let artifacts = match check.log.strip_prefix(&prefix) {
                        Some(path) => vec![ReviewArtifact {
                            path: path.to_owned(),
                            side: EvidenceSide::Log,
                        }],
                        None => {
                            review
                                .warnings
                                .push(format!("The log for {} is outside this run.", check.name));
                            Vec::new()
                        }
                    };
                    let verdict = match check.exit_code {
                        Some(0) => "VERIFIED",
                        Some(_) => "NOT VERIFIED",
                        None => "INCONCLUSIVE",
                    };
                    review.claims.push(ReviewClaim {
                        claim: format!("{} exits successfully", check.name),
                        verdict: verdict.into(),
                        check: match check.exit_code {
                            Some(code) => format!("{} (exit {code})", check.command),
                            None => check.command,
                        },
                        artifacts,
                    });
                }
            }
            Ok(_) => review
                .warnings
                .push("The check log belongs to another run.".into()),
            Err(error) => review.warnings.push(error),
        }
    }
}
