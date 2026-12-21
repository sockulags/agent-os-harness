//! Spec 56: the running agent processes and Harness's own, with what each uses.

use harness_acp::Sampler;
use harness_contracts::{ResourceKind, ResourceRow, Resources, Role};

/// A process to sample, with who it is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    pub kind: ResourceKind,
    pub pid: u32,
    pub provider: Option<String>,
    pub thread: Option<String>,
    pub thread_title: Option<String>,
    pub worker: Option<String>,
    pub role: Option<Role>,
}

impl Target {
    /// Harness's own process.
    pub fn harness() -> Self {
        Self {
            kind: ResourceKind::Harness,
            pid: std::process::id(),
            provider: None,
            thread: None,
            thread_title: None,
            worker: None,
            role: None,
        }
    }
}

/// One sample of every target. A process that ended since it was listed is left out.
pub fn sample(sampler: &mut Sampler, targets: Vec<Target>, sample_seconds: u64) -> Resources {
    let mut seen = std::collections::HashSet::new();
    let targets: Vec<_> = targets.into_iter().filter(|t| seen.insert(t.pid)).collect();
    let pids: Vec<(String, u32)> = targets
        .iter()
        .map(|target| (target.pid.to_string(), target.pid))
        .collect();
    #[cfg(windows)]
    let samples = sampler.agent_trees(&pids, std::time::Instant::now());
    #[cfg(not(windows))]
    let samples = sampler.sample(&pids, std::time::Instant::now());
    let rows = targets
        .into_iter()
        .filter_map(|target| {
            let sample = samples.iter().find(|sample| sample.pid == target.pid)?;
            Some(ResourceRow {
                kind: target.kind,
                pid: target.pid,
                provider: target.provider,
                thread: target.thread,
                thread_title: target.thread_title,
                worker: target.worker,
                role: target.role,
                memory_bytes: sample.memory_bytes,
                cpu_percent: sample.cpu_percent,
            })
        })
        .collect();
    Resources {
        rows,
        private_agent_trees: cfg!(windows).then_some(true),
        sample_seconds,
    }
}
