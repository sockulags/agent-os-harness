//! Bind Git review to the report accepted by the host. A clean beta stamp alone
//! cannot detect someone replacing a recording after the report was accepted.
use crate::review::read_evidence;
use crate::run_gate::{ReviewScope, evidence_dir};
use harness_contracts::{LocalVerification, MediaFile, MediaKind, RunState};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fmt::Write;
use std::io::{BufRead, BufReader};
use std::path::Path;

fn recording(project: &Path, run: &str, name: &str, digest: &mut Sha256) -> Option<MediaFile> {
    if name.contains(':')
        || name
            .split(['/', '\\'])
            .any(|s| matches!(s, "" | "." | ".."))
    {
        return None;
    }
    let path = project
        .canonicalize()
        .ok()?
        .join(evidence_dir(project))
        .join(run)
        .join(name);
    if path.canonicalize().ok()? != path || !path.is_file() {
        return None;
    }
    let kind = crate::media::kind_of(&path);
    let file = std::fs::File::open(&path).ok()?;
    let bytes = file.metadata().ok()?.len();
    if bytes == 0 {
        return None;
    }
    digest.update(bytes.to_be_bytes());
    let mut reader = BufReader::new(file);
    let mut read = 0;
    loop {
        let data = reader.fill_buf().ok()?;
        if data.is_empty() {
            break;
        }
        digest.update(data);
        let len = data.len();
        read += len as u64;
        if read > bytes {
            return None;
        }
        reader.consume(len);
    }
    if read != bytes {
        return None;
    }
    Some(MediaFile {
        shape: crate::media::shape(&path),
        path: path.display().to_string(),
        kind,
        bytes,
    })
}

fn read(project: &Path, state: &RunState) -> Option<(LocalVerification, String)> {
    if state.verified != Some(true) {
        return None;
    }
    let run = state.run.as_deref()?;
    let summary = read_evidence(project, run, "summary.md").ok()?;
    let report = read_evidence(project, run, "evidence.json").ok()?;
    let stamp = summary.lines().rev().find_map(|line| {
        line.strip_prefix("<!-- agent-os-evidence: ")?
            .strip_suffix(" -->")
    })?;
    let (revision, diff) = stamp.split_once(' ')?;
    if revision.len() != 40 || !revision.bytes().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let mut digest = Sha256::new();
    digest.update(summary.as_bytes());
    digest.update([0]);
    digest.update(report.as_bytes());
    let data: Value = serde_json::from_str(&report).ok()?;
    let claims = data["claims"].as_array()?;
    let mut files = Vec::new();
    if let Some(name) = data["video"]["file"].as_str() {
        let video = recording(project, run, name, &mut digest)?;
        if video.kind != MediaKind::Video {
            return None;
        }
        files.push(video);
    }
    for claim in claims {
        for side in ["baseline", "treatment"] {
            for kind in ["text", "image"] {
                if let Some(name) = claim[side][kind].as_str() {
                    let file = recording(project, run, name, &mut digest)?;
                    if side == "treatment" && kind == "image" && file.kind == MediaKind::Image {
                        files.push(file);
                    }
                }
            }
        }
    }
    let covers_project = ReviewScope::covers_project(project, claims);
    let claims = claims
        .iter()
        .filter_map(|c| c["claim"].as_str().map(String::from))
        .collect();
    let proof = LocalVerification {
        revision: revision.to_owned(),
        // First 12 digits of SHA256 of an empty working diff and no untracked names.
        current: covers_project && diff == "e3b0c44298fc",
        claims,
        files,
    };
    let mut hash = String::new();
    for byte in digest.finalize() {
        write!(hash, "{byte:02x}").ok()?;
    }
    Some((proof, hash))
}

pub(crate) fn capture(project: &Path, state: &RunState) -> Option<String> {
    read(project, state).map(|(_, digest)| digest)
}

pub fn for_review(project: &Path, state: &RunState, head: &str) -> Option<LocalVerification> {
    let (mut proof, digest) = read(project, state)?;
    proof.current &= proof.revision == head && state.report_digest.as_ref() == Some(&digest);
    Some(proof)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_the_accepted_commit_and_original_file_match() {
        let home = tempfile::tempdir().unwrap();
        let dir = home.path().join(crate::run_gate::EVIDENCE).join("demo");
        std::fs::create_dir_all(&dir).unwrap();
        let sha = "a".repeat(40);
        let mut state = RunState {
            run: Some("demo".into()),
            verified: Some(true),
            ..Default::default()
        };
        std::fs::write(
            dir.join("summary.md"),
            format!("<!-- agent-os-evidence: {sha} e3b0c44298fc -->"),
        )
        .unwrap();
        std::fs::write(
            dir.join("evidence.json"),
            r#"{"claims":[{"claim":"Saved","treatment":{"text":"output.txt"}}],"video":{"file":"demo.mp4"}}"#,
        )
        .unwrap();
        let video = dir.join("demo.mp4");
        std::fs::write(&video, "before").unwrap();
        let log = dir.join("output.txt");
        std::fs::write(&log, "pass").unwrap();
        state.report_digest = capture(home.path(), &state);
        assert!(for_review(home.path(), &state, &sha).unwrap().current);
        assert!(
            !for_review(home.path(), &state, &"b".repeat(40))
                .unwrap()
                .current
        );
        std::fs::write(&log, "fail").unwrap();
        assert!(!for_review(home.path(), &state, &sha).unwrap().current);
        std::fs::write(&log, "pass").unwrap();
        std::fs::write(&video, "edited").unwrap();
        assert!(!for_review(home.path(), &state, &sha).unwrap().current);
        std::fs::write(
            dir.join("evidence.json"),
            r#"{"claims":[],"video":{"file":"../other.mp4"}}"#,
        )
        .unwrap();
        assert!(for_review(home.path(), &state, &sha).is_none());
    }

    #[test]
    fn a_review_of_another_checkout_cannot_confirm_the_project_pull_request() {
        let home = tempfile::tempdir().unwrap();
        let project = home.path().join("project");
        let other = home.path().join("linked checkout");
        std::fs::create_dir(&other).unwrap();
        let dir = project.join(crate::run_gate::EVIDENCE).join("demo");
        std::fs::create_dir_all(&dir).unwrap();
        let sha = "a".repeat(40);
        std::fs::write(
            dir.join("summary.md"),
            format!("<!-- agent-os-evidence: {sha} e3b0c44298fc -->"),
        )
        .unwrap();
        for (checkout, expected) in [(&project, true), (&other, false)] {
            let report = serde_json::json!({"claims":[{
                "claim":"Independent review",
                "check":format!("Reviewed\nWorktree: {}", checkout.display())
            }]});
            std::fs::write(dir.join("evidence.json"), report.to_string()).unwrap();
            let mut state = RunState {
                run: Some("demo".into()),
                verified: Some(true),
                ..Default::default()
            };
            state.report_digest = capture(&project, &state);
            assert_eq!(
                for_review(&project, &state, &sha).unwrap().current,
                expected
            );
        }
    }
}
