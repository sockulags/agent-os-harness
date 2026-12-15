//! Orchestrator, ledger, gate and settings.

pub mod adapters;
pub mod agent_os;
pub mod checkpoints;
pub mod checks;
pub mod clock;
pub mod folders;
pub mod graph;
pub mod ledger;
pub mod matrix;
pub mod mcp;
pub mod media;
pub mod memory;
pub mod paths;
pub mod preferences;
pub mod probe;
pub mod proof;
pub mod providers;
pub mod release;
pub mod renders;
pub mod resources;
pub mod review;
pub mod run_gate;
pub mod session;
pub mod settings;
pub mod settings_change;
pub mod sidebar;
pub mod update;
pub mod versions;
pub mod view;
pub mod workers;
pub mod worktree;

#[doc(hidden)]
pub fn phase(label: &str, since: std::time::Instant) -> std::time::Instant {
    if std::env::var_os("HARNESS_PHASES").is_some() {
        eprintln!("PHASE {label} {:.1}", since.elapsed().as_secs_f64() * 1000.);
    }
    std::time::Instant::now()
}
