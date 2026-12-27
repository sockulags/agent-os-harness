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
    assert_eq!(suggest(saved, "Testa mobilen").roles[0].id, "sam");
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
