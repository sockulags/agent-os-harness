use super::*;

#[tokio::test]
async fn live_update_keeps_a_stopped_prerequisite_and_retry_when_an_unrelated_step_is_added() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let left = json!({"id":"left","text":"Left","status":"completed"});
    let right = json!({"id":"right","text":"Right","status":"completed"});
    let next = json!({"id":"b","text":"Next","dependsOn":["a"]});
    let script = [
        call(
            "write_task_list",
            json!({"items":[left,right,{"id":"a","text":"First","dependsOn":["left","right"]},next]}),
        ),
        call(
            "delegate",
            json!({"role":"reader","brief":"wait","group":"a"}),
        ),
        call("stop_worker", json!({"id":"w1"})),
        call("wait_workers", json!({"ids":["w1"]})),
        call(
            "write_task_list",
            json!({"items":[
                {"id":"x","text":"Independent"},left,right,
                {"id":"a","text":"First","dependsOn":["left","right"]},
                next
            ]}),
        ),
    ]
    .join("\n");
    let (mut session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let view = session.view().unwrap();
    let graph = view.graph.unwrap();
    assert_eq!(graph[3].status, "stopped");
    assert_eq!(graph[3].owner.as_deref(), Some("w1"));
    assert!(graph[3].retry && view.workers[0].can_restart);
    assert_eq!(graph[4].waiting, ["a"]);
    session
        .send(&call(
            "write_task_list",
            json!({"items":[
                {"id":"x","text":"Independent"},left,right,
                {"id":"a","text":"First","dependsOn":["right","left"]},next
            ]}),
        ))
        .await
        .unwrap();
    let reordered = session.view().unwrap();
    let graph = reordered.graph.unwrap();
    assert_eq!(graph[3].status, "stopped");
    assert_eq!(graph[3].owner.as_deref(), Some("w1"));
    assert!(graph[3].retry && reordered.workers[0].can_restart);
    assert_eq!(graph[4].waiting, ["a"]);
    let workers = session.workers();
    assert!(
        workers
            .delegate_task(
                "reader",
                "say forbidden",
                None,
                Some("b".into()),
                Default::default()
            )
            .unwrap_err()
            .contains("b waits for a")
    );
    let retry = workers.restart("w1", None).unwrap();
    assert_eq!(
        session.view().unwrap().graph.unwrap()[3].owner.as_deref(),
        Some(retry.id.as_str())
    );
    workers.stop(&retry.id).unwrap();
    workers.wait(&[retry.id]).await;
    session.close().await;
}

use harness_contracts::StepStatus;

#[tokio::test]
async fn lead_can_take_over_failed_work_and_release_its_dependents() {
    let world = World::new();
    let mut deps = world.harness(|_| {}).await;
    deps.providers[0]
        .env
        .insert("FAKE_ACP_QUOTA".into(), "partial".into());
    let list = |status: &str| {
        call(
            "write_task_list",
            json!({"items":[
                {"id":"a","text":"Read","status":status}, {"id":"b","text":"Check","dependsOn":["a"]}
            ]}),
        )
    };
    let script = [
        list("pending"),
        call(
            "delegate",
            json!({"role":"reader","brief":"which model","group":"a"}),
        ),
        call("wait_workers", json!({"ids":["w1"]})),
        "say Worker returned".into(),
    ]
    .join("\n");
    let (mut session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), &script)
            .await
            .unwrap();
    let failed = session.view().unwrap();
    assert_eq!(failed.plan[0].status, StepStatus::Failed);
    assert_eq!(failed.plan[1].status, StepStatus::Blocked);
    assert!(failed.graph.unwrap()[0].retry);
    assert!(failed.workers[0].report.as_deref().unwrap().contains("429"));
    session.send(&list("in_progress")).await.unwrap();
    let active = session.view().unwrap();
    let graph = active.graph.unwrap();
    assert_eq!(active.plan[0].status, StepStatus::InProgress);
    assert!(graph[0].owner.is_none() && !graph[0].retry);
    assert_eq!(graph[1].waiting, ["a"]);
    assert_eq!(active.workers[0].previous_attempt, Some(true));
    assert!(!active.workers[0].can_restart);
    let workers = session.workers();
    assert!(workers.restart("w1", None).is_err());
    session.send(&list("completed")).await.unwrap();
    let current = session.view().unwrap();
    assert_eq!(current.plan[0].status, StepStatus::Completed);
    assert_eq!(current.plan[1].status, StepStatus::Pending);
    let workers = session.workers();
    let next = workers
        .delegate_task(
            "reader",
            "say checked",
            None,
            Some("b".into()),
            Default::default(),
        )
        .unwrap();
    workers.wait(&[next.id]).await;
    let id = session.id();
    session.close().await;
    let stored = harness_core::session::stored_view(&deps, &id).unwrap();
    assert!(
        stored
            .plan
            .iter()
            .all(|step| step.status == StepStatus::Completed)
    );
    assert!(
        stored
            .graph
            .unwrap()
            .iter()
            .all(|node| node.status == "completed" && !node.retry)
    );
    assert_eq!(stored.workers[0].state, WorkerState::Failed);
    assert_eq!(stored.workers[0].previous_attempt, Some(true));
    assert_eq!(stored.workers[1].previous_attempt, None);
}

#[tokio::test]
async fn retry_without_task_ids_replaces_only_the_named_attempt_across_reopen() {
    let world = World::new();
    let mut deps = world.harness(|_| {}).await;
    deps.providers[0]
        .env
        .insert("FAKE_ACP_QUOTA".into(), "partial".into());
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    let workers = session.workers();
    for _ in 0..2 {
        let w = workers.delegate("reader", "which model").unwrap();
        workers.wait(&[w.id]).await;
    }
    let retry = workers.restart("w1", Some("strong".into())).unwrap();
    workers.wait(&[retry.id]).await;
    let live = session.view().unwrap();
    assert!(!live.workers[0].can_restart && live.workers[1].can_restart);
    let id = session.id();
    session.close().await;
    let stored = harness_core::session::stored_view(&deps, &id).unwrap();
    for view in [live, stored] {
        assert_eq!(
            view.workers
                .iter()
                .map(|w| (w.state, w.previous_attempt))
                .collect::<Vec<_>>(),
            [
                (WorkerState::Failed, Some(true)),
                (WorkerState::Failed, None),
                (WorkerState::Done, None)
            ]
        );
    }
}
