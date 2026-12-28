use super::*;
use crate::projects::{create, get, path};

#[test]
fn legacy_projects_suggest_locally_and_keep_explicit_defaults_across_reload() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let p = create(home, "Shop", "", "chat").unwrap();
    let mut value = serde_json::to_value([&p]).unwrap();
    value[0].as_object_mut().unwrap().remove("squad");
    std::fs::write(path(home), value.to_string()).unwrap();
    let state = get(home, &p.id).unwrap().squad;
    assert_eq!(state, SquadState::default());
    for question in [
        "How is checkout doing",
        "Vad testar Sam",
        "Checkout?",
        "Hej",
    ] {
        assert!(suggest(state.clone(), question).roles.is_empty());
    }
    let mut selection = suggest(state.clone(), "Fix checkout and test on iPhone");
    assert_eq!(selection.roles.len(), 2);
    selection.save_default = true;
    selection.roles.remove(0);
    selection.roles[0].name = "Luna".into();
    let saved = edit(home, &p.id, None, selection.clone(), false).unwrap();
    assert_eq!(get(home, &p.id).unwrap().squad, saved);
    assert_eq!(saved.defaults[0].name, "Luna");
    assert!(
        edit(home, &p.id, None, selection, false)
            .unwrap_err()
            .starts_with("SQUAD_STALE")
    );
    assert_eq!(suggest(saved, "Testa mobilen").roles[0].id, "pip");
}

#[test]
fn failed_submission_restores_only_squad_and_concurrent_edits_cannot_win() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let p = create(home, "Shop", "", "chat").unwrap();
    let mut choice = suggest(p.squad.clone(), "Fix checkout");
    choice.save_default = true;
    let pending = Pending::prepare(home, &p.chat, choice.clone()).unwrap();
    assert!(
        edit(home, &p.id, None, choice, false)
            .unwrap_err()
            .starts_with("SQUAD_BUSY")
    );
    change(home, &p.id, |p| {
        p.about = "Changed".into();
        Ok(())
    })
    .unwrap();
    drop(pending);
    let after = get(home, &p.id).unwrap();
    assert_eq!(after.squad, p.squad);
    assert_eq!(after.about, "Changed");
    let _first = Reservation::take(home, &p.id, Some(("a", "jo"))).unwrap();
    assert!(Reservation::take(home, &p.id, Some(("a", "jo"))).is_err());
    assert!(Reservation::take(home, &p.id, Some(("a", "sam"))).is_ok());
}

#[test]
fn rejects_invalid_roles_without_mutating_state() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let p = create(home, "Shop", "", "chat").unwrap();
    for i in 0..6 {
        let mut selection = suggest(p.squad.clone(), "Fix checkout");
        let r = &mut selection.roles[0];
        match i {
            0 => r.name = "a\nb".into(),
            1 => r.animal = "whale".into(),
            2 => r.task = " ".into(),
            3 => r.id = "../chat".into(),
            4 => selection.roles.push(selection.roles[0].clone()),
            _ => selection.roles[0].name = "a".repeat(41),
        }
        assert!(
            matches!(Pending::prepare(home,&p.chat,selection),Err(e) if e.starts_with("SQUAD_INVALID"))
        );
    }
    assert_eq!(get(home, &p.id).unwrap(), p);
}

#[test]
fn picks_general_roles_for_tasks_but_not_conversation() {
    for (text, expected) in [
        (
            "Bygg en inloggning och testa den",
            vec!["Builder", "Tester"],
        ),
        (
            "När jag trycker på Spara händer ingenting. Se till att knappen fungerar igen.",
            vec!["Builder"],
        ),
        (
            "When I press Save nothing happens. Please make it work again.",
            vec!["Builder"],
        ),
        ("När ska vi testa?", vec![]),
        ("What is checkout.test.ts?", vec![]),
        ("Vad är en granskning? Hur testar man?", vec![]),
        (
            "Testa kassan. Fixa felet. Testa igen.",
            vec!["Builder", "Tester"],
        ),
        ("Se till att testa formuläret.", vec!["Tester"]),
        ("Kan du granska koden?", vec!["Reviewer"]),
        (
            "Jämför lösningar och granska riskerna",
            vec!["Reviewer", "Researcher"],
        ),
        ("Research the alternatives", vec!["Researcher"]),
        ("Review this change", vec!["Reviewer"]),
        ("Test the build", vec!["Tester"]),
        ("Fix the bug without tests", vec!["Builder"]),
        ("Kan du förklara vad tester är?", vec![]),
        ("How did the review go?", vec![]),
        ("Vad gör en Builder", vec![]),
        ("Testa inte", vec![]),
        ("/setup tester", vec![]),
    ] {
        let result = suggest(SquadState::default(), text);
        assert_eq!(
            result
                .roles
                .iter()
                .map(|r| r.task.as_str())
                .collect::<Vec<_>>(),
            expected,
            "{text}"
        );
    }
}

#[test]
fn only_the_original_example_pair_is_upgraded_and_history_stays_intact() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let mut old = create(home, "Shop", "", "chat").unwrap();
    old.squad.defaults.truncate(2);
    old.squad.defaults[0].task = "Checkout".into();
    old.squad.defaults[1].task = "Mobile tests".into();
    old.squad.revision = "after-a-task".into();
    let pair = old.squad.defaults.clone();
    old.squad.assignments.push(SquadAssignment {
        id: "last".into(),
        members: vec![SquadMember {
            role: pair[0].clone(),
            thread: Some("t1".into()),
            removed: false,
        }],
    });
    let load_old = |roles: Vec<SquadRole>| {
        let mut data = serde_json::to_value([&old]).unwrap();
        data[0]
            .as_object_mut()
            .unwrap()
            .remove("squadDefaultsVersion");
        data[0]["squad"]["defaults"] = serde_json::json!(roles);
        std::fs::write(path(home), data.to_string()).unwrap();
        get(home, &old.id).unwrap().squad
    };
    let state = load_old(pair.clone());
    assert_eq!(
        state
            .defaults
            .iter()
            .map(|r| (r.task.as_str(), r.animal.as_str()))
            .collect::<Vec<_>>(),
        [
            ("Builder", "rabbit"),
            ("Reviewer", "owl"),
            ("Researcher", "octopus"),
            ("Tester", "turtle")
        ]
    );
    assert_eq!(state.assignments, old.squad.assignments);
    assert_eq!(state.revision, old.squad.revision);
    let mut custom = pair.clone();
    custom[1].task = "Safari tests".into();
    for roles in [
        vec![],
        pair[..1].to_vec(),
        custom,
        pair.iter().rev().cloned().collect(),
    ] {
        assert_eq!(load_old(roles.clone()).defaults, roles);
    }
    let selection = SquadSelection {
        automatic: None,
        revision: state.revision,
        roles: pair.clone(),
        save_default: true,
    };
    edit(home, &old.id, None, selection, false).unwrap();
    assert_eq!(get(home, &old.id).unwrap().squad.defaults, pair);
}
