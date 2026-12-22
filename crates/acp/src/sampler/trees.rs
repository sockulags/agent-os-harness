//! Windows resources page only. The ACP PID can be crab.exe or a launcher.
use super::*;
use std::collections::{HashSet, VecDeque};

// Each root owns itself. Never follow a stale parent link into an older
// process, cross a separately labelled root, or count unrelated desktop
// children as agents.
fn owners(
    roots: &HashSet<u32>,
    desktop: u32,
    links: &HashMap<u32, (Option<u32>, u64)>,
) -> HashMap<u32, u32> {
    let mut children = HashMap::<u32, Vec<u32>>::new();
    for (&pid, &(parent, born)) in links {
        if let Some(parent) = parent
            && parent != desktop
            && !roots.contains(&pid)
            && links
                .get(&parent)
                .is_some_and(|&(_, start)| start > 0 && start <= born)
        {
            children.entry(parent).or_default().push(pid);
        }
    }
    let mut result = HashMap::new();
    let mut todo = VecDeque::new();
    for &root in roots {
        if links.contains_key(&root) {
            todo.push_back((root, root));
        }
    }
    while let Some((pid, owner)) = todo.pop_front() {
        if result.insert(pid, owner).is_none() {
            for &child in children.get(&pid).into_iter().flatten() {
                todo.push_back((child, owner));
            }
        }
    }
    result
}

impl Sampler {
    /// Keep a distinct history for the page. A new descendant starts with
    /// unknown CPU. An exiting one cannot subtract from a sibling's delta.
    pub fn agent_trees(&mut self, targets: &[(String, u32)], now: Instant) -> Vec<ProcessSample> {
        let desktop = std::process::id();
        let roots: HashSet<_> = targets.iter().map(|(_, pid)| *pid).collect();
        let Ok(mut snapshot) = System::new() else {
            return vec![];
        };
        let desktop_only = [Pid::from_u32(desktop)];
        let scope = if roots.iter().all(|pid| *pid == desktop) {
            ProcessesToUpdate::Some(&desktop_only)
        } else {
            ProcessesToUpdate::All
        };
        snapshot.refresh_processes_specifics(scope, true, ProcessRefreshKind::nothing());
        let links = snapshot
            .processes()
            .iter()
            .map(|(pid, p)| (pid.as_u32(), (p.parent().map(Pid::as_u32), p.start_time())))
            .collect();
        let by_pid = owners(&roots, desktop, &links);
        let pids: Vec<_> = by_pid.keys().copied().map(Pid::from_u32).collect();
        snapshot.refresh_processes_specifics(
            ProcessesToUpdate::Some(&pids),
            true,
            ProcessRefreshKind::nothing().with_memory().with_cpu(),
        );
        let mut previous = HashMap::new();
        let mut rows = vec![];
        for (provider, root) in targets {
            let valid = |pid: u32| {
                snapshot.process(Pid::from_u32(pid)).filter(|p| {
                    links
                        .get(&pid)
                        .is_some_and(|(_, born)| *born == p.start_time())
                })
            };
            if valid(*root).is_none() {
                continue;
            }
            let mut row = ProcessSample {
                pid: *root,
                provider: provider.clone(),
                memory_bytes: 0,
                cpu_time_ms: 0,
                cpu_percent: None,
            };
            for (&pid, &owner) in &by_pid {
                if owner != *root {
                    continue;
                }
                let Some(process) = valid(pid) else { continue };
                // sysinfo on Windows maps virtual_memory to PrivateUsage.
                row.memory_bytes += process.virtual_memory();
                let cpu = process.accumulated_cpu_time();
                row.cpu_time_ms += cpu;
                let key = (owner, pid, process.start_time());
                if let Some(&(then, last)) = self.tree_previous.get(&key)
                    && let Some(wall) = now.checked_duration_since(then)
                    && wall.as_millis() > 0
                    && cpu >= last
                {
                    *row.cpu_percent.get_or_insert(0.0) +=
                        (cpu - last) as f32 * 100.0 / wall.as_millis() as f32;
                }
                previous.insert(key, (now, cpu));
            }
            rows.push(row);
        }
        self.tree_previous = previous;
        rows
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::process::{Command, Stdio};

    #[test]
    fn live_tree_releases_child_memory() {
        const ROLE: &str = "HARNESS_MEMORY_TEST_ROLE";
        fn start(role: &str) -> std::process::Child {
            let mut child = Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "sampler::trees::tests::live_tree_releases_child_memory",
                    "--nocapture",
                ])
                .env(ROLE, role)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .spawn()
                .unwrap();
            let mut lines = BufReader::new(child.stdout.as_mut().unwrap()).lines();
            assert!(lines.any(|line| line.unwrap().ends_with("allocated")));
            child
        }
        fn signal() {
            println!("allocated");
            std::io::stdout().flush().unwrap();
        }
        fn wait() {
            std::io::stdin().read_line(&mut String::new()).unwrap();
        }
        match std::env::var(ROLE).as_deref() {
            Ok("leaf") => {
                let bytes = vec![42_u8; 32 * 1024 * 1024];
                signal();
                wait();
                std::hint::black_box(bytes);
                return;
            }
            Ok("agent") => {
                let mut leaf = start("leaf");
                signal();
                wait();
                drop(leaf.stdin.take());
                assert!(leaf.wait().unwrap().success());
                signal();
                wait();
                return;
            }
            _ => {}
        }
        let mut agent = start("agent");
        let mut sampler = Sampler::new();
        let targets = [("fixture".to_string(), agent.id())];
        let start = Instant::now();
        let full = sampler.agent_trees(&targets, start);
        println!(
            "first tree sample {:?}, bytes {}",
            start.elapsed(),
            full[0].memory_bytes
        );
        assert_eq!(full[0].cpu_percent, None);
        writeln!(agent.stdin.as_mut().unwrap()).unwrap();
        assert!(
            BufReader::new(agent.stdout.as_mut().unwrap())
                .lines()
                .any(|line| line.unwrap().ends_with("allocated"))
        );
        let reduced = sampler.agent_trees(&targets, Instant::now());
        assert!(full[0].memory_bytes > reduced[0].memory_bytes + 24 * 1024 * 1024);
        drop(agent.stdin.take());
        assert!(agent.wait().unwrap().success());
        assert!(sampler.agent_trees(&targets, Instant::now()).is_empty());
    }

    #[test]
    fn nested_roots_are_disjoint_and_reused_parents_are_rejected() {
        let links = HashMap::from([
            (1, (None, 1)),
            (2, (Some(1), 2)),
            (3, (Some(2), 3)),
            (4, (Some(3), 4)),
            (5, (Some(4), 4)),
            (6, (Some(1), 2)),
            (7, (Some(2), 1)),
            (8, (Some(9), 3)),
            (9, (Some(8), 3)),
        ]);
        assert_eq!(
            owners(&HashSet::from([1, 2, 4, 99]), 1, &links),
            HashMap::from([(1, 1), (2, 2), (3, 2), (4, 4), (5, 4)])
        );
    }
}
