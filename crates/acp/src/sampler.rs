use std::collections::HashMap;
use std::time::Instant;

use harness_contracts::ProcessSample;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

#[cfg(windows)]
mod trees;

/// Reads CPU and memory of agent processes. CPU share is measured between two samples.
/// On a platform sysinfo cannot read, samples are empty.
pub struct Sampler {
    system: Option<System>,
    previous: HashMap<u32, (Instant, u64)>,
    #[cfg(windows)]
    tree_previous: HashMap<(u32, u32, u64), (Instant, u64)>,
}

impl Default for Sampler {
    fn default() -> Self {
        Self::new()
    }
}

impl Sampler {
    pub fn new() -> Self {
        Self {
            system: System::new().ok(),
            previous: HashMap::new(),
            #[cfg(windows)]
            tree_previous: HashMap::new(),
        }
    }

    pub fn sample(&mut self, targets: &[(String, u32)], now: Instant) -> Vec<ProcessSample> {
        let Some(system) = self.system.as_mut() else {
            return Vec::new();
        };
        let pids: Vec<Pid> = targets.iter().map(|(_, pid)| Pid::from_u32(*pid)).collect();
        system.refresh_processes_specifics(
            ProcessesToUpdate::Some(&pids),
            true,
            ProcessRefreshKind::nothing().with_memory().with_cpu(),
        );
        let mut samples = Vec::with_capacity(targets.len());
        for (provider, pid) in targets {
            let Some(process) = system.process(Pid::from_u32(*pid)) else {
                self.previous.remove(pid);
                continue;
            };
            let cpu_time_ms = process.accumulated_cpu_time();
            let cpu_percent = self.previous.get(pid).and_then(|(then, cpu_then)| {
                let wall_ms = now.checked_duration_since(*then)?.as_millis();
                (wall_ms > 0)
                    .then(|| cpu_time_ms.saturating_sub(*cpu_then) as f32 / wall_ms as f32 * 100.0)
            });
            self.previous.insert(*pid, (now, cpu_time_ms));
            samples.push(ProcessSample {
                provider: provider.clone(),
                pid: *pid,
                memory_bytes: process.memory(),
                cpu_time_ms,
                cpu_percent,
            });
        }
        samples
    }
}
