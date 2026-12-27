//! U10 ground truth: a scripted investigation with the fake agent as main agent, then a
//! restart of Harness and the thread going on.
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use std::time::{Duration, Instant};

use harness_contracts::{
    AgentOsSettings, CapabilityMatrix, CheckId, CheckResult, CheckStatus, ProviderDefinition,
    ProviderReport, ProviderStatus, RunPhase, Settings, ThreadChoice, ThreadEvent, Trust,
};
use harness_contracts::{ContextUse, LiveText, ThreadItem};
use harness_core::mcp::McpServer;
use harness_core::session::{self, SessionDeps, SessionError, ThreadSession, main_agent_choices};

#[path = "session/broken.rs"]
mod broken;
#[path = "session/choices.rs"]
mod choices;
#[path = "session/decisions.rs"]
mod decisions;
#[path = "session/gemini.rs"]
mod gemini;
#[path = "session/handover.rs"]
mod handover;
#[path = "session/model.rs"]
mod model;
#[path = "session/parallel.rs"]
mod parallel;
#[path = "session/runs.rs"]
mod runs;
#[path = "session/skills.rs"]
mod skills;
#[path = "session/steering.rs"]
mod steering;
mod support;
#[path = "session/tokens.rs"]
mod tokens;
#[path = "session/view.rs"]
mod view;
#[path = "session/work.rs"]
mod work;
#[path = "session/world.rs"]
mod world;
use support::{fake, matrix, report};
use world::{World, events};
