//! ACP client and process supervisor.
//!
//! Harness talks to every provider over ACP. Only the command line that starts an adapter is
//! provider specific; everything else here is the protocol.

pub mod account;
mod connection;
pub mod crab;
mod error;
mod gate;
mod sampler;
mod supervisor;
mod tree;

pub use agent_client_protocol_schema::v1 as schema;
pub use connection::{AgentConnection, AgentEvent, Steered, steers, tasks};
pub use error::AcpError;
pub use gate::{Gate, GateDecision, GateFuture, GateRequest};
pub use sampler::Sampler;
pub use supervisor::Supervisor;
pub use tree::{kill as kill_group, no_window, no_window_async, own_group};

/// Recognize local Antigravity launches, including absolute paths on Windows.
pub fn is_antigravity(def: &harness_contracts::ProviderDefinition) -> bool {
    let binary = def.command.rsplit(['/', '\\']).next().unwrap_or_default();
    def.args.first().is_some_and(|arg| arg == "acp")
        && (binary.eq_ignore_ascii_case("agy") || binary.eq_ignore_ascii_case("agy.exe"))
}
