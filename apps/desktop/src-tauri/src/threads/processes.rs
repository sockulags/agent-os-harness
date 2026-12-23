//! What Harness and its agents use, and stopping one of them.
use super::*;

/// Spec 56: one sample of Harness and the open thread's agent processes.
#[tauri::command(async)]
pub fn resources(threads: Shared<'_>) -> Resources {
    let deps = threads.deps();
    let mut targets = vec![Target::harness()];
    let titles = deps
        .store()
        .list()
        .unwrap_or_default()
        .into_iter()
        .map(|meta| (meta.id, meta.title))
        .collect::<HashMap<_, _>>();
    for controls in threads.all() {
        let title = titles.get(&controls.id).cloned();
        if let Some((provider, pid)) = controls.canceller.process() {
            targets.push(Target {
                kind: ResourceKind::MainAgent,
                pid,
                provider: Some(provider),
                thread: Some(controls.id.clone()),
                thread_title: title.clone(),
                worker: None,
                role: None,
            });
        }
        for (worker, role, provider, pid) in controls.workers.processes() {
            targets.push(Target {
                kind: ResourceKind::Worker,
                pid,
                provider: Some(provider),
                thread: Some(controls.id.clone()),
                thread_title: title.clone(),
                worker: Some(worker),
                role: Some(role),
            });
        }
    }
    let mut sampler = threads
        .sampler
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    resources::sample(
        &mut sampler,
        targets,
        deps.settings.resources.sample_seconds,
    )
}

/// Spec 57: stops a main agent's or a worker's process from the resources page.
#[tauri::command]
pub async fn stop_process(
    threads: Shared<'_>,
    thread: String,
    worker: Option<String>,
) -> Result<(), String> {
    let (canceller, workers) = match threads.controls(&thread) {
        Some(controls) => (controls.canceller.clone(), controls.workers.clone()),
        _ => return Err("that thread is not open, so its agents are not running".into()),
    };
    match worker {
        Some(worker) => workers.stop(&worker),
        None => {
            canceller.stop_process().await;
            Ok(())
        }
    }
}
