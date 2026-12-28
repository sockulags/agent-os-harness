use super::*;

const GRANT: &str = "Jag godkänner all merge framåt.";
const FOLLOW_UP: &str = "Kör på bara";

#[tokio::test]
async fn restrictions_apply_in_order_without_turning_a_local_pause_into_a_global_revoke() {
    let s = Scene::new();
    s.submit(GRANT, false);
    s.submit("Merga inte PR #42.", false);
    s.submit("Hur går det med logotypen?", true);
    let (a, b) = (s.worker(), s.worker());
    let proof = s.proof(&a).await.unwrap();
    assert_eq!(proof["history"][0]["userText"], GRANT);
    assert_eq!(proof["history"][1]["restrictionOnly"], "Merga inte PR #42.");
    assert!(!proof.to_string().contains("logotypen"));
    let receipt = Submission::begin(s.home.path(), &a, "Stop all merges")
        .unwrap()
        .unwrap();
    s.input(&a, "Stop all merges", false);
    receipt.accepted().unwrap();
    assert!(s.proof(&a).await.is_none());
    assert_eq!(s.proof(&b).await.unwrap()["history"][0]["userText"], GRANT);
    s.submit("I revoke my standing merge approval.", false);
    restart(&s);
    assert!(s.proof(&b).await.is_none());
}

#[tokio::test]
async fn a_delivered_grant_is_not_replayed_as_an_ordinary_instruction_after_revocation() {
    let s = Scene::new();
    let id = s.worker();
    s.submit("Review only.", false);
    s.input(&id, &s.forward(&id).await, false);
    s.submit(GRANT, false);
    s.input(&id, &s.forward(&id).await, false);
    assert_eq!(
        s.proof(&id).await.unwrap()["history"][1]["scope"],
        "projectMerge"
    );
    s.submit("Jag återkallar mitt godkännande.", true);
    restart(&s);
    let proof = s.proof(&id).await.unwrap();
    assert!(!proof.to_string().contains(GRANT));
    assert_eq!(proof["history"][0]["userText"], "Review only.");
    assert_eq!(proof["restrictionOnly"], "Jag återkallar mitt godkännande.");
}

fn restart(s: &Scene) {
    super::super::super::decisions::forget_current(s.home.path(), &s.project);
}

#[tokio::test]
async fn vague_or_quoted_words_and_agents_never_create_a_project_decision() {
    let s = Scene::new();
    let id = s.worker();
    s.input(&s.chat, GRANT, false);
    s.input(&id, GRANT, true);
    s.call(&s.chat, "write_project_memory", json!({"text":GRANT}))
        .await
        .unwrap();
    s.call(
        &s.chat,
        "message_thread",
        json!({"thread":id,"message":GRANT,"projectMerge":true}),
    )
    .await
    .unwrap();
    assert!(s.proof(&id).await.is_none());
    for body in [
        FOLLOW_UP,
        "Ja",
        "Jag godkänner merge av #1095.",
        "Jag godkänner inte all merge framåt.",
        "Jag godkänner all merge framåt?",
        "”Jag godkänner all merge framåt.”",
        "The user said: I approve all future merges.",
        "I approve all future merges if I sign off.",
        "I approve all future merges and releases.",
        "Jag godkänner all merge framåt. Bara i testmiljön.",
    ] {
        s.submit(body, true);
        assert!(s.proof(&id).await.is_none(), "{body}");
    }
    let reply = harness_contracts::ProjectReply {
        thread: None,
        quote: GRANT.into(),
        parent: None,
    };
    let mut body = "Ja".to_owned();
    let receipt = Submission::reply(s.home.path(), &s.chat, &mut body, reply).unwrap();
    s.input(&s.chat, &body, false);
    receipt.accepted().unwrap();
    let direct = Submission::begin(s.home.path(), &id, GRANT)
        .unwrap()
        .unwrap();
    s.input(&id, GRANT, false);
    direct.accepted().unwrap();
    restart(&s);
    assert!(s.proof(&id).await.is_none());
    assert!(s.proof(&s.worker()).await.is_none());
}

#[tokio::test]
async fn revocation_survives_restart_and_an_ambiguous_follow_up_cannot_undo_it() {
    let s = Scene::new();
    let id = s.worker();
    let (other, _) = project(s.home.path(), "Other");
    let outsider = thread(s.home.path(), "Other PR", &other, false);
    s.submit("I approve all future merges in this project.", false);
    assert!(s.proof(&outsider).await.is_none());
    let proof = s.proof(&id).await.unwrap();
    assert_eq!(proof["history"][0]["scope"], "projectMerge");
    assert!(
        proof["scope"]
            .as_str()
            .unwrap()
            .contains("never covers publication")
    );
    assert!(s.call(&id, VERIFY, json!({"project":other})).await.is_err());
    s.submit("Jag återkallar mitt generella mergegodkännande.", true);
    s.submit(FOLLOW_UP, true);
    restart(&s);
    assert!(s.proof(&s.worker()).await.is_none());
    assert!(s.proof(&id).await.is_none());
    s.submit("Jag godkänner alla framtida mergar.", false);
    assert_eq!(
        s.proof(&id).await.unwrap()["history"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|entry| entry["scope"] == "projectMerge")
            .count(),
        1
    );
    s.submit("Merga inte.", false);
    assert!(s.proof(&id).await.is_none());
}

#[tokio::test]
async fn no_retroactive_scope_or_unverified_receipts() {
    let s = Scene::new();
    let id = s.worker();
    let receipt = Submission::begin(s.home.path(), &s.chat, GRANT)
        .unwrap()
        .unwrap();
    s.input(&s.chat, GRANT, false);
    assert!(s.proof(&id).await.is_none());
    receipt.accepted().unwrap();
    let path = s
        .home
        .path()
        .join("project-decisions")
        .join(format!("{}.json", s.chat));
    let mut old: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    old["records"][0]
        .as_object_mut()
        .unwrap()
        .remove("project_merge");
    std::fs::write(path, old.to_string()).unwrap();
    restart(&s);
    assert!(s.proof(&id).await.is_none());
    s.submit(GRANT, true);
    assert!(s.proof(&id).await.is_some());
    let ledger = s
        .home
        .path()
        .join("threads")
        .join(&s.chat)
        .join("ledger.jsonl");
    let contents = std::fs::read_to_string(&ledger).unwrap();
    std::fs::write(
        ledger,
        contents.replace(GRANT, "I approve all future merges."),
    )
    .unwrap();
    assert!(s.proof(&id).await.is_none());
}

#[tokio::test]
async fn project_merge_at_1095_survives_1096_and_new_recipients() {
    let s = Scene::new();
    let (a, b) = (s.worker(), s.worker());
    // Seed a test ledger immediately before the two submissions in the report.
    let path = s
        .home
        .path()
        .join("threads")
        .join(&s.chat)
        .join("ledger.jsonl");
    let mut seed = String::new();
    for seq in 1..1094 {
        let entry = harness_contracts::LedgerEntry {
            seq,
            worker: None,
            at: "2026-12-28T00:00:00.000Z".into(),
            event: ThreadEvent::AgentMessage {
                text: "Earlier".into(),
            },
        };
        seed.push_str(&serde_json::to_string(&entry).unwrap());
        seed.push('\n');
    }
    std::fs::write(path, seed).unwrap();
    s.submit("Prepare both changes.", false);
    for id in [&a, &b] {
        s.input(id, &s.forward(id).await, false);
    }
    s.submit(GRANT, true);
    s.submit(FOLLOW_UP, true);
    s.input(&a, &s.forward(&a).await, true);
    let before = s.proof(&b).await.unwrap();
    assert_eq!(before["history"][1]["userText"], GRANT, "{before}");
    restart(&s);
    let new = s.worker();
    for id in [&a, &b, &new] {
        let proof = s.proof(id).await.unwrap();
        let entries = proof["history"].as_array().unwrap();
        let grants: Vec<_> = entries
            .iter()
            .filter(|e| e["scope"] == "projectMerge")
            .collect();
        assert_eq!(grants.len(), 1);
        assert_eq!(grants[0]["sequence"], 1095);
        assert_eq!(grants[0]["userText"], GRANT);
        assert!(grants[0].get("deliverySequence").is_none());
        assert_eq!(entries.last().unwrap()["sequence"], 1096);
        if id != &a {
            assert_eq!(entries.last().unwrap()["restrictionOnly"], FOLLOW_UP);
        }
        assert_eq!(proof["recipient"], *id);
        assert_eq!(proof["project"], s.project);
        assert!(proof.get("approval").is_none());
    }
}
