//! ACP client and process supervisor.
//!
//! Harness talks to every provider over ACP. Only the command line that starts an adapter is
//! provider specific; everything else here is the protocol.

pub mod account;
mod connection;
mod error;
mod gate;
mod sampler;
mod supervisor;
mod tree;

pub use agent_client_protocol_schema::v1 as schema;
pub use connection::{AgentConnection, AgentEvent, Steered, steers};
pub use error::AcpError;
pub use gate::{Gate, GateDecision, GateFuture, GateRequest};
pub use sampler::Sampler;
pub use supervisor::Supervisor;
pub use tree::{kill as kill_group, no_window, no_window_async, own_group};
