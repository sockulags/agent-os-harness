use super::*;

/// How a message opens a block that compares two pictures.
const COMPARISON: &str = "```difference";

/// Spec 45 rev 6: a finished turn keeps its last message, open cards, errors and settings in
/// view; the rest goes under one line.
pub(super) fn fold_turn(turn: Vec<ThreadItem>, stats: TurnStats) -> Vec<ThreadItem> {
    let last = turn
        .iter()
        .rposition(|item| matches!(item, ThreadItem::Agent { .. }));
    let mut folded = Vec::new();
    let mut kept = Vec::new();
    let mut reply = None;
    for (index, item) in turn.into_iter().enumerate() {
        match item {
            _ if Some(index) == last => reply = Some(item),
            ThreadItem::Aside { .. }
            | ThreadItem::Card { answer: None, .. }
            | ThreadItem::User { steered: true, .. }
            | ThreadItem::Error { .. }
            | ThreadItem::Render { .. }
            | ThreadItem::Setting { .. } => kept.push(item),
            other => folded.push(other),
        }
    }
    // Spec 75: what the turn showed stays in view under its reply, not inside the fold.
    let mut shown: Vec<MediaGroup> = Vec::new();
    for item in &mut folded {
        // Spec 101: a comparison inside the fold keeps the pictures it draws.
        if let ThreadItem::Agent { media, text, .. } = item
            && !text.contains(COMPARISON)
        {
            shown.append(media);
        }
    }
    folded.retain(|item| !matches!(item, ThreadItem::Agent { text, .. } if text.is_empty()));
    if let Some(ThreadItem::Agent { media, .. }) = &mut reply
        && !shown.is_empty()
    {
        shown.append(media);
        *media = shown;
    }
    let mut items = Vec::new();
    if !folded.is_empty() {
        items.push(ThreadItem::Turn {
            summary: turn_summary(&folded),
            items: folded,
            seconds: stats.seconds,
            input_tokens: stats.input_tokens,
            output_tokens: stats.output_tokens,
        });
    }
    items.extend(kept);
    if let Some(ThreadItem::Agent { diffs, .. }) = &mut reply {
        *diffs = turn_diffs(&items);
    }
    items.extend(reply);
    items
}

/// Spec 68: the files a turn changed, one entry per file in first-change order.
fn turn_diffs(items: &[ThreadItem]) -> Vec<FileDiff> {
    let mut merged: Vec<FileDiff> = Vec::new();
    let steps = items.iter().flat_map(|item| match item {
        ThreadItem::Turn { items, .. } => items.iter().collect::<Vec<_>>(),
        other => vec![other],
    });
    let tools = steps.flat_map(|item| match item {
        ThreadItem::Activity { steps, .. } => steps.iter().collect::<Vec<_>>(),
        other => vec![other],
    });
    for tool in tools {
        let ThreadItem::Tool { diffs, .. } = tool else {
            continue;
        };
        for change in diffs {
            match merged.iter_mut().find(|known| known.path == change.path) {
                Some(known) => {
                    known.added += change.added;
                    known.removed += change.removed;
                    known.patch = format!("{}\n{}", known.patch, change.patch);
                }
                None => merged.push(change.clone()),
            }
        }
    }
    merged
}

/// What a folded turn's line says: its steps counted as an activity line does, plus refusals.
fn turn_summary(items: &[ThreadItem]) -> String {
    let steps: Vec<ThreadItem> = items
        .iter()
        .flat_map(|item| match item {
            ThreadItem::Activity { steps, .. } => steps.clone(),
            _ => Vec::new(),
        })
        .collect();
    let refused = items
        .iter()
        .filter(|item| {
            matches!(
                item,
                ThreadItem::Gate {
                    decision: Decision::Refused,
                    ..
                }
            )
        })
        .count();
    let parts: Vec<String> = [
        (!steps.is_empty()).then(|| summary(&steps)),
        count(refused, "1 step not allowed", "# steps not allowed"),
    ]
    .into_iter()
    .flatten()
    .collect();
    if parts.is_empty() {
        "worked".to_owned()
    } else {
        parts.join(" · ")
    }
}

/// Files shown before this turn's reply must not land on the previous turn.
pub(super) fn last_media(items: &mut [ThreadItem]) -> Option<&mut Vec<MediaGroup>> {
    items
        .iter_mut()
        .rev()
        .take_while(|item| !matches!(item, ThreadItem::User { .. } | ThreadItem::TurnEnded { .. }))
        .find_map(|item| match item {
            ThreadItem::Agent { media, .. } => Some(media),
            _ => None,
        })
}

/// show_media, streamed messages and the final link can all name the same output.
/// Fold the saved paths, without consulting the filesystem during ledger replay.
pub(super) fn unique_media(mut items: Vec<ThreadItem>) -> Vec<ThreadItem> {
    let mut seen = std::collections::HashSet::new();
    for item in &mut items {
        match item {
            ThreadItem::User { steered: false, .. } | ThreadItem::TurnEnded { .. } => seen.clear(),
            ThreadItem::Agent { media, text, .. } => {
                // Spec 101: a comparison draws its pictures even when the turn has shown them.
                let mut own = std::collections::HashSet::new();
                let compares = text.contains(COMPARISON);
                for group in media.iter_mut() {
                    group.files.retain(|file| {
                        let id = identity(&file.path);
                        let first = seen.insert(id.clone());
                        own.insert(id) && (first || compares)
                    });
                    if group.folder.is_none() {
                        group.total = group.files.len().try_into().unwrap_or(u32::MAX);
                    }
                }
                media.retain(|group| !group.files.is_empty());
            }
            _ => {}
        }
    }
    items
}

fn identity(path: &str) -> String {
    // Windows paths are sometimes returned as file URLs and sometimes by the host.
    if path.as_bytes().get(1) == Some(&b':') || path.starts_with(r"\\") {
        let windows = path.replace('/', r"\").to_lowercase();
        if let Some(share) = windows.strip_prefix(r"\\?\unc\") {
            return format!(r"\\{share}");
        }
        return windows.trim_start_matches(r"\\?\").to_owned();
    }
    path.to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use harness_contracts::{MediaFile, MediaKind};

    #[test]
    fn path_identity_preserves_case_sensitive_files_and_recognizes_windows_shares() {
        assert_ne!(identity("/files/Test"), identity("/files/test"));
        assert_eq!(
            identity(r"\\?\UNC\server\a\File"),
            identity(r"\\server\a\file")
        );
    }

    #[test]
    fn folder_and_loose_files_overlap_but_equal_names_in_different_paths_remain() {
        let file = |path: &str| MediaFile {
            path: path.into(),
            kind: MediaKind::Image,
            bytes: 42,
            shape: None,
        };
        let agent = |folder: Option<&str>, files| ThreadItem::Agent {
            text: "Results".into(),
            at: String::new(),
            diffs: vec![],
            media: vec![MediaGroup {
                folder: folder.map(str::to_owned),
                total: 4,
                files,
            }],
        };
        let items = unique_media(vec![
            agent(Some("shots"), vec![file(r"C:\shots\one.png")]),
            agent(
                None,
                vec![file("c:/shots/ONE.png"), file("c:/else/one.png")],
            ),
            agent(None, vec![file(r"\\?\C:\shots\one.png")]),
        ]);
        let groups: Vec<_> = items
            .iter()
            .filter_map(|item| match item {
                ThreadItem::Agent { media, .. } => Some(media),
                _ => None,
            })
            .collect();
        assert_eq!(groups[0][0].total, 4);
        assert_eq!(groups[1][0].total, 1);
        assert_eq!(groups[1][0].files[0].path, "c:/else/one.png");
        assert!(groups[2].is_empty());
    }
}
