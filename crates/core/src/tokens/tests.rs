use super::*;

/// 2026-12-08, 22:00 UTC: 23:00 in Stockholm.
const NOW: u64 = 1_796_767_200_000;
const HOUR: u64 = 3_600_000;

fn row(at: u64, provider: &str, model: Option<&str>, thread: &str, tokens: (u64, u64)) -> Row {
    Row {
        at: utc(at),
        provider: provider.into(),
        model: model.map(str::to_owned),
        role: "main".into(),
        thread: thread.into(),
        input_tokens: Some(tokens.0),
        output_tokens: Some(tokens.1),
        unclear: false,
    }
}

fn write(home: &Path, rows: &[(u64, Row)]) {
    for (at, row) in rows {
        append(home, row, *at).unwrap();
    }
}

fn count(input: u64, output: u64, turns: u32) -> TokenCount {
    TokenCount {
        input,
        output,
        turns,
        ..TokenCount::default()
    }
}

#[test]
fn only_adapters_known_to_count_a_whole_turn_are_trusted() {
    let codex = "@agentclientprotocol/codex-acp";
    let claude = "@agentclientprotocol/claude-agent-acp";
    for (package, version, trusted) in [
        (codex, "2.14.1", true),
        (codex, "2.3.0", true),
        (codex, "2.2.1", false),
        (codex, "3.0.0-preview.1", true),
        (claude, "0.119.1", true),
        (claude, "0.29.0", false),
        (codex, "unknown", false),
        ("my-codex-acp", "2.14.1", false),
        ("Antigravity ACP Server", "1.6.0", false),
    ] {
        assert_eq!(
            counts_per_turn(package, version),
            trusted,
            "{package} {version}"
        );
    }
}

#[test]
fn days_follow_the_users_midnight_and_not_the_utc_file() {
    assert_eq!(utc(NOW), "2026-12-08T22:00:00.000Z");
    let home = tempfile::tempdir().unwrap();
    // Midnight in Stockholm is 23:00 UTC the day before.
    let today = NOW - 23 * HOUR;
    let week = today - 6 * DAY;
    let rows = [
        (week - 1, (1000, 1000)),
        (week, (100, 10)),
        (today - 1, (20, 2)),
        (today, (3, 1)),
        (NOW, (4, 1)),
    ]
    .map(|(at, tokens)| (at, row(at, "claude", Some("Opus"), "a", tokens)));
    write(home.path(), &rows);
    let seen = summary(home.path(), today, week).unwrap();
    assert_eq!(seen.providers.len(), 1);
    assert_eq!(seen.providers[0].models[0].today, count(7, 2, 2));
    assert_eq!(seen.providers[0].models[0].week, count(127, 14, 4));
}

#[test]
fn each_provider_and_model_has_its_own_numbers() {
    let home = tempfile::tempdir().unwrap();
    let silent = Row {
        input_tokens: None,
        output_tokens: None,
        ..row(NOW, "gemini", None, "b", (0, 0))
    };
    let unclear = Row {
        input_tokens: None,
        output_tokens: None,
        unclear: true,
        ..row(NOW, "local", None, "b", (0, 0))
    };
    write(
        home.path(),
        &[
            (NOW, row(NOW, "claude", Some("Haiku"), "a", (1, 1))),
            (NOW, row(NOW, "claude", Some("Opus"), "a", (50, 5))),
            (NOW, row(NOW, "codex", None, "a", (7, 7))),
            (NOW, silent),
            (NOW, unclear),
        ],
    );
    let seen = summary(home.path(), NOW, NOW).unwrap();
    let ids: Vec<_> = seen.providers.iter().map(|p| p.provider.as_str()).collect();
    assert_eq!(ids, ["claude", "codex", "gemini", "local"]);
    let models: Vec<_> = seen.providers[0]
        .models
        .iter()
        .map(|m| m.model.as_deref())
        .collect();
    assert_eq!(models, [Some("Opus"), Some("Haiku")]);
    let gemini = &seen.providers[2].models[0].today;
    assert_eq!((gemini.turns, gemini.unreported, gemini.unclear), (1, 1, 0));
    let local = &seen.providers[3].models[0].today;
    assert_eq!((local.turns, local.unreported, local.unclear), (1, 0, 1));
    // A thread nobody could count is not a heavy one.
    let threads: Vec<_> = seen.threads.iter().map(|t| t.id.as_str()).collect();
    assert_eq!(threads, ["a"]);
}

#[test]
fn a_damaged_line_costs_only_itself() {
    let home = tempfile::tempdir().unwrap();
    write(home.path(), &[(NOW, row(NOW, "codex", None, "a", (1, 1)))]);
    let path = home.path().join(FOLDER).join(file_name(NOW));
    let mut file = std::fs::File::options().append(true).open(&path).unwrap();
    // Not UTF-8, a date that is none, and a line a crash cut short.
    file.write_all(b"\xff\xfe\n").unwrap();
    let undated = serde_json::to_string(&row(NOW, "codex", None, "a", (9, 9))).unwrap();
    let undated = undated.replace("2026-12-08", "yesterday");
    file.write_all(format!("{undated}\n{{\"at\":\"2026").as_bytes())
        .unwrap();
    drop(file);
    write(home.path(), &[(NOW, row(NOW, "codex", None, "a", (2, 2)))]);
    let seen = summary(home.path(), NOW, NOW).unwrap();
    assert_eq!(seen.providers[0].models[0].today, count(3, 3, 2));
    assert_eq!(seen.skipped, 3);
}

#[test]
fn ninety_days_stay_and_other_files_are_left_alone() {
    let home = tempfile::tempdir().unwrap();
    let folder = home.path().join(FOLDER);
    std::fs::create_dir_all(&folder).unwrap();
    for age in [89, 90, 200] {
        std::fs::write(folder.join(file_name(NOW - age * DAY)), "").unwrap();
    }
    std::fs::write(folder.join("notes.jsonl"), "").unwrap();
    write(home.path(), &[(NOW, row(NOW, "codex", None, "a", (1, 1)))]);
    let mut left: Vec<_> = std::fs::read_dir(&folder)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    left.sort();
    assert_eq!(
        left,
        [
            file_name(NOW - 89 * DAY),
            file_name(NOW),
            "notes.jsonl".into()
        ]
    );
}

#[test]
fn a_deleted_thread_keeps_its_tokens_but_not_its_title() {
    let home = tempfile::tempdir().unwrap();
    let store = ThreadStore::new(home.path().join("threads"));
    let [gone, kept] = ["Gone", "Kept"].map(|title| {
        store
            .create(title, "codex", None)
            .unwrap()
            .meta()
            .id
            .clone()
    });
    write(
        home.path(),
        &[
            (NOW, row(NOW, "codex", None, &gone, (90, 9))),
            (NOW, row(NOW, "codex", None, &kept, (10, 1))),
        ],
    );
    store
        .update_meta(&gone, |meta| meta.archived = true)
        .unwrap();
    crate::storage::delete_thread(home.path(), &gone).unwrap();
    let seen = summary(home.path(), NOW, NOW).unwrap();
    assert_eq!(seen.threads.len(), 2);
    assert_eq!(
        (&seen.threads[0].title, seen.threads[0].deleted),
        (&None, true)
    );
    assert_eq!(seen.threads[0].week, count(90, 9, 1));
    assert_eq!(seen.threads[1].title.as_deref(), Some("Kept"));
    assert!(!seen.threads[1].deleted);
    assert_eq!(seen.providers[0].models[0].week, count(100, 10, 2));
}

#[test]
fn a_ledger_that_cannot_be_written_stops_nothing() {
    let home = tempfile::tempdir().unwrap();
    std::fs::write(home.path().join(FOLDER), "a file in the way").unwrap();
    TokenLedger::new(home.path(), "a").turn_ended("codex", "main", None);
    assert_eq!(
        std::fs::read_to_string(home.path().join(FOLDER)).unwrap(),
        "a file in the way"
    );
}

#[test]
fn nothing_recorded_yet_is_an_empty_summary() {
    let home = tempfile::tempdir().unwrap();
    assert_eq!(
        summary(home.path(), NOW, NOW).unwrap(),
        TokenSummary::default()
    );
}
