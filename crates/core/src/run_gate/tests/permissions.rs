use super::*;

struct Refuse(Mutex<Vec<String>>);

impl Asker for Refuse {
    fn ask(&self, question: String, _options: Vec<String>) -> AskFuture {
        self.0.lock().unwrap().push(question);
        Box::pin(async { "Refuse".into() })
    }
}

#[tokio::test]
async fn command_prompt_and_record_share_a_subject_without_authorizing_the_tool() {
    let dir = tempfile::tempdir().unwrap();
    let events = Arc::new(Mutex::new(Vec::new()));
    let record = events.clone();
    let asker = Arc::new(Refuse(Mutex::default()));
    let hub = RunHub::new(
        gate(dir.path()),
        Arc::new(move |event| record.lock().unwrap().push(event)),
        asker.clone(),
    );
    for (command, title, expected) in [
        ("", Some("harness: read_playbook"), "harness: read_playbook"),
        ("echo hello", Some("different label"), "echo hello"),
        (" ", None, "an unnamed tool (provider supplied no command)"),
    ] {
        let request = serde_json::from_value(json!({
            "sessionId":"a", "toolCall":{"toolCallId":"exec","kind":"execute","rawInput":{"command":command}},
            "options":[{"optionId":"allow","name":"Allow","kind":"allow_once"},{"optionId":"deny","name":"Refuse","kind":"reject_once"}]
        })).unwrap();
        let decision = hub
            .check_with_title("fake", GateRequest::Permission(request), title)
            .await;
        assert!(matches!(decision, GateDecision::Refuse { .. }));
        assert_eq!(
            asker.0.lock().unwrap().pop().unwrap(),
            format!("The agent wants to run `{expected}`. Allow it?")
        );
        let events = std::mem::take(&mut *events.lock().unwrap());
        assert_eq!(events.len(), 2);
        for event in events {
            assert!(matches!(event, ThreadEvent::Gate {subject,..} if subject == expected));
        }
    }
}

#[tokio::test]
async fn ask_me_questions_unknown_tools_but_not_reads_or_harness_tools() {
    let dir = tempfile::tempdir().unwrap();
    let asker = Arc::new(Refuse(Mutex::default()));
    let hub = RunHub::new(gate(dir.path()), Arc::new(|_| {}), asker.clone());
    let ask = |kind: Option<&str>, title: &str| {
        let mut call = json!({"toolCallId":"x","title":title});
        if let Some(kind) = kind {
            call["kind"] = kind.into();
        }
        let request = serde_json::from_value(json!({
            "sessionId":"a", "toolCall":call,
            "options":[{"optionId":"allow","name":"Allow","kind":"allow_once"}]
        }))
        .unwrap();
        hub.check("fake", GateRequest::Permission(request))
    };
    for (kind, title) in [
        (Some("read"), "a.rs"),
        (Some("search"), "grep"),
        (Some("think"), "plan"),
        (Some("other"), "mcp__harness__read_playbook"),
        (None, "read_playbook (harness MCP Server)"),
    ] {
        assert_eq!(ask(kind, title).await, GateDecision::Allow, "{title}");
    }
    assert!(asker.0.lock().unwrap().is_empty());
    let unknown = [
        (Some("fetch"), "https://x.test"),
        (Some("other"), "mcp__mail__send"),
        (None, "mcp__harness__; send"),
        (None, ""),
    ];
    for (kind, title) in unknown {
        assert!(matches!(
            ask(kind, title).await,
            GateDecision::Refuse { .. }
        ));
    }
    assert_eq!(asker.0.lock().unwrap().len(), unknown.len());
    hub.set_trust(Trust::Standard);
    assert_eq!(ask(None, "mcp__mail__send").await, GateDecision::Allow);
}

use harness_contracts::{CommandCategory::*, CommandPermission::*};

#[tokio::test]
async fn issue_work_in_compound_commands_obeys_category_and_thread_trust() {
    let dir = tempfile::tempdir().unwrap();
    let events = Arc::new(Mutex::new(Vec::new()));
    let record = events.clone();
    let asker = Arc::new(Refuse(Mutex::default()));
    let hub = RunHub::new(
        gate(dir.path()),
        Arc::new(move |event| record.lock().unwrap().push(event)),
        asker.clone(),
    );
    let run = |cmd: &str| hub.0.clone().command(cmd.into(), None, None);
    let claim = r#"ts=$(date -u +%FT%TZ); for p in "2523 fix/a" "2481 fix/b"; do set -- $p; gh issue edit $1 --add-label 'status:claimed' >/dev/null && gh issue comment $1 --body "Claimed, branch $2, $ts" >/dev/null && echo "claimed $1"; done"#;
    let release = r#"gh issue edit 2505 --remove-label "status:claimed" >/dev/null && echo removed; for n in 2523 2481 2529; do gh issue view $n --json state; done"#;
    hub.set_trust(Trust::Standard);
    for cmd in [claim, release] {
        assert!(matches!(run(cmd).await, GateDecision::Refuse { .. }));
    }
    assert_eq!(asker.0.lock().unwrap().len(), 2);
    let mut settings = GateSettings {
        permissions: [(GithubIssues, Allow), (ForcePush, Deny), (GitPush, Ask)].into(),
        ..Default::default()
    };
    hub.set_settings(settings.clone()).unwrap();
    for cmd in [claim, release, "gh issue view 1", "echo 'gh issue edit 1'"] {
        assert!(matches!(run(cmd).await, GateDecision::Allow));
    }
    for cmd in [
        "gh issue edit 1 && git push",
        "gh issue comment 2; npm run deploy",
        "gh issue delete 23",
    ] {
        assert!(matches!(run(cmd).await, GateDecision::Refuse { .. }));
    }
    assert_eq!(asker.0.lock().unwrap().len(), 5);
    hub.set_trust(Trust::Ask);
    assert!(matches!(run(claim).await, GateDecision::Refuse { .. }));
    hub.set_trust(Trust::Full);
    assert!(matches!(run("git push").await, GateDecision::Allow));
    for trust in [Trust::Full, Trust::Ask, Trust::Standard] {
        hub.set_trust(trust);
        let cmd = "gh issue edit 1 && git push; git push --force-with-lease";
        assert!(
            matches!(run(cmd).await,GateDecision::Refuse { reason } if reason.contains("gate.permissions.forcePush"))
        );
        assert!(
            matches!(events.lock().unwrap().last(), Some(ThreadEvent::Gate {rule,subject,decision:Decision::Refused,..}) if rule=="command-permission" && subject==cmd)
        );
    }
    assert_eq!(asker.0.lock().unwrap().len(), 6);
    settings.permissions.insert(GithubIssues, Deny);
    hub.set_settings(settings).unwrap();
    assert!(
        matches!(hub.0.clone().command(String::new(),Some("gh issue edit 8".into()), None).await,GateDecision::Refuse {reason} if reason.contains("githubIssues"))
    );
}

struct Asked(Mutex<Vec<CardRequest>>);

impl Asker for Asked {
    fn ask(&self, _question: String, _options: Vec<String>) -> AskFuture {
        unreachable!("a permission always comes with its explanation")
    }

    fn ask_card(&self, card: CardRequest) -> AskFuture {
        self.0.lock().unwrap().push(card);
        Box::pin(async { "Refuse".into() })
    }
}

#[tokio::test]
async fn a_permission_card_says_what_the_command_does_why_harness_asks_and_what_the_agent_says() {
    use harness_contracts::{ApprovalAction, ApprovalReason};
    let dir = tempfile::tempdir().unwrap();
    let asker = Arc::new(Asked(Mutex::default()));
    let hub = RunHub::new(gate(dir.path()), Arc::new(|_| {}), asker.clone());
    hub.set_settings(GateSettings {
        confirm_patterns: vec!["^make world".into()],
        permissions: [(ForcePush, Ask)].into(),
        ..Default::default()
    })
    .unwrap();
    let run = async |command: &str, description: &str| {
        let request = serde_json::from_value(json!({
            "sessionId":"a", "toolCall":{"toolCallId":"x","kind":"execute","rawInput":{"command":command,"description":description}},
            "options":[{"optionId":"allow","name":"Allow","kind":"allow_once"}]
        }))
        .unwrap();
        hub.check("fake", GateRequest::Permission(request)).await;
        let card = asker.0.lock().unwrap().pop();
        card.map(|card| card.approval.unwrap())
    };
    hub.set_trust(Trust::Standard);
    let force = run("rm -rf dist && git push -f", " Publish the\n fix ")
        .await
        .unwrap();
    assert_eq!(force.action, ApprovalAction::Command);
    assert_eq!(force.subject, "rm -rf dist && git push -f");
    // Deleting is allowed here, but the user still learns that the command does it.
    assert_eq!(force.effects, [ForcePush, Delete]);
    assert_eq!(
        force.why,
        ApprovalReason::Category {
            category: ForcePush
        }
    );
    assert_eq!(force.purpose.as_deref(), Some("Publish the fix"));
    let own = run("make world", "").await.unwrap();
    assert!(matches!(own.why, ApprovalReason::Pattern { pattern } if pattern == "^make world"));
    assert_eq!((own.effects.len(), own.purpose), (0, None));
    assert!(run("echo hello", "").await.is_none());
    hub.set_trust(Trust::Ask);
    let long = run("echo hello", &"å".repeat(400)).await.unwrap();
    assert_eq!(long.why, ApprovalReason::AskMe);
    assert_eq!(long.purpose.unwrap().chars().count(), 301);
}

#[test]
fn category_rules_distinguish_ordinary_work_from_deletion_merge_and_force_push() {
    let settings = GateSettings {
        confirm_patterns: vec![],
        ..Default::default()
    };
    for (category, cmd) in [
        (GithubIssues, "for n in 1 2; do gh issue edit $n; done"),
        (PullRequests, "gh pr review 4 --approve"),
        (Workflows, "gh workflow run publish.yml"),
        (GitPush, "git push origin main"),
        (ForcePush, "bash -lc 'git push -uf origin main'"),
        (ForcePush, "git.exe -C \"a b\" push --mirror"),
        (ForcePush, "git push origin +main"),
        (Merge, "gh pr merge 1"),
        (Merge, "gh -R org/repo pr merge 6"),
        (GithubIssues, "gh --repo=org/repo issue comment 3"),
        (Merge, "git merge --ff-only main"),
        (Publish, "gh release create v4"),
        (Deploy, "npm run deploy"),
        (Delete, "gh.exe issue delete 6"),
        (Delete, "gh release delete v4"),
        (Delete, "pwsh -Command \"Remove-Item -Recurse tmp\""),
        (Delete, "rm -rf tmp"),
        (Database, "psql -c 'delete from customers'"),
        (Network, "gh api -X PATCH /repos/a/b"),
        (Messages, "mail -s subject team"),
    ] {
        for other in command_access(&settings, &[]) {
            let rule = GateSettings {
                permissions: [(other.category, Deny)].into(),
                ..settings.clone()
            };
            assert_eq!(
                denied_category(&rule, cmd).is_some(),
                category == other.category,
                "{cmd} / {:?}",
                other.category
            );
        }
    }
}

#[test]
fn explicit_choices_preserve_extra_confirmation_patterns_and_inherit_old_settings() {
    let dir = tempfile::tempdir().unwrap();
    let mut gate = gate(dir.path());
    let mut settings = GateSettings {
        confirm_patterns: vec!["private-command".into()],
        ..Default::default()
    };
    gate.set_settings(settings.clone()).unwrap();
    assert!(gate.confirmation_for("gh issue edit 1").is_none());
    settings.permissions = [
        (GithubIssues, Ask),
        (PullRequests, Allow),
        (ForcePush, Allow),
        (GitPush, Ask),
    ]
    .into();
    gate.set_settings(settings).unwrap();
    assert!(gate.confirmation_for("gh issue edit 1").is_some());
    assert!(gate.confirmation_for("gh pr close 4").is_none());
    assert!(gate.confirmation_for("git push -f").is_none());
    assert!(gate.confirmation_for("git push -f; git push").is_some());
    assert_eq!(
        gate.confirmation_for("gh pr edit 2; private-command")
            .as_deref(),
        Some("private-command")
    );
}

struct Yes(Mutex<Vec<String>>);

impl Asker for Yes {
    fn ask(&self, question: String, _options: Vec<String>) -> AskFuture {
        self.0.lock().unwrap().push(question);
        Box::pin(async { "Allow".into() })
    }
}

#[tokio::test]
async fn a_yes_covers_the_write_it_was_about_once() {
    let dir = tempfile::tempdir().unwrap();
    let asker = Arc::new(Yes(Mutex::default()));
    let gate = RunGate::open(RunConfig {
        project: dir.path().into(),
        work_skill: PathBuf::new(),
        settings: GateSettings::default(),
        trust: Trust::Ask,
        home: PathBuf::new(),
    })
    .unwrap();
    let hub = RunHub::new(gate, Arc::new(|_| {}), asker.clone());
    let asked = || std::mem::take(&mut *asker.0.lock().unwrap()).len();
    let file = |name: &str| dir.path().join(name);
    let permission = |title: String, paths: &[PathBuf]| {
        let locations: Vec<_> = paths.iter().map(|path| json!({"path": path})).collect();
        let request = serde_json::from_value(json!({
            "sessionId":"a", "toolCall":{"toolCallId":"w","kind":"edit","title":title,"locations":locations},
            "options":[{"optionId":"allow","name":"Allow","kind":"allow_once"}]
        }))
        .unwrap();
        hub.check("fake", GateRequest::Permission(request))
    };
    let write = |session: &str, path: PathBuf| {
        let session_id = session.to_owned();
        hub.check("fake", GateRequest::WriteFile { session_id, path })
    };
    let (one, two) = (file("one.txt"), file("two.txt"));
    let shown = format!("Write {}", one.display());

    permission(shown.clone(), &[one.clone(), two.clone()]).await;
    assert_eq!(asked(), 1);
    write("a", one.clone()).await;
    assert_eq!(asked(), 0, "the same change is not asked about twice");
    write("a", one.clone()).await;
    write("a", two.clone()).await;
    assert_eq!(asked(), 2, "a second write and an unnamed file ask");

    permission(
        "Write bigone.txt, one.txt.bak".into(),
        std::slice::from_ref(&one),
    )
    .await;
    permission("Write one.txt".into(), std::slice::from_ref(&two)).await;
    write("a", one.clone()).await;
    assert_eq!(asked(), 3, "a name inside another name is not the file");

    permission("Write one.txt".into(), std::slice::from_ref(&one)).await;
    write("b", one.clone()).await;
    assert_eq!(asked(), 2, "another session asks for itself");
    hub.user_wrote().unwrap();
    write("a", one).await;
    assert_eq!(asked(), 1, "a yes does not outlive the turn");
}

struct Later;

impl Asker for Later {
    fn ask(&self, _question: String, _options: Vec<String>) -> AskFuture {
        Box::pin(async { "Not until the checks are done".into() })
    }
}

#[tokio::test]
async fn a_permission_can_wait_for_the_checks_without_being_a_no() {
    let dir = tempfile::tempdir().unwrap();
    let hub = RunHub::new(gate(dir.path()), Arc::new(|_| {}), Arc::new(Later));
    let request = serde_json::from_value(json!({
        "sessionId":"a", "toolCall":{"toolCallId":"x","kind":"execute","rawInput":{"command":"git push"}},
        "options":[{"optionId":"allow","name":"Allow","kind":"allow_once"}]
    }))
    .unwrap();
    let decision = hub.check("fake", GateRequest::Permission(request)).await;
    assert!(
        matches!(decision, GateDecision::Refuse { reason } if reason.starts_with("Not yet.") && reason.contains("ask again"))
    );
}
