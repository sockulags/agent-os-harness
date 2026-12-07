use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use agent_client_protocol_schema::v1 as acp;
use harness_contracts::{AgentsSettings, ProcessSample, ProviderDefinition};
use tokio::sync::mpsc;

use crate::connection::{AgentConnection, AgentEvent};
use crate::error::AcpError;
use crate::gate::Gate;
use crate::sampler::Sampler;

struct Running {
    connection: Arc<AgentConnection>,
    initialized: acp::InitializeResponse,
    last_used: Instant,
}

/// Starts agents when a session first needs them and stops them when they sit idle.
///
/// Time is passed in by the caller so the idle rule can be tested without waiting.
pub struct Supervisor {
    providers: HashMap<String, ProviderDefinition>,
    idle_stop: Duration,
    gate: Arc<dyn Gate>,
    events: mpsc::UnboundedSender<AgentEvent>,
    running: HashMap<String, Running>,
    sampler: Sampler,
}

impl Supervisor {
    pub fn new(
        providers: impl IntoIterator<Item = ProviderDefinition>,
        settings: &AgentsSettings,
        gate: Arc<dyn Gate>,
        events: mpsc::UnboundedSender<AgentEvent>,
    ) -> Self {
        Self {
            providers: providers
                .into_iter()
                .map(|provider| (provider.id.clone(), provider))
                .collect(),
            idle_stop: Duration::from_secs(settings.idle_stop_seconds),
            gate,
            events,
            running: HashMap::new(),
            sampler: Sampler::new(),
        }
    }

    /// Returns the provider's initialized agent, starting it if it is not running.
    pub async fn agent(
        &mut self,
        provider: &str,
        now: Instant,
    ) -> Result<Arc<AgentConnection>, AcpError> {
        if let Some(running) = self.running.get_mut(provider) {
            running.last_used = now;
            return Ok(Arc::clone(&running.connection));
        }
        let definition = self
            .providers
            .get(provider)
            .ok_or_else(|| AcpError::UnknownProvider(provider.to_owned()))?;
        let connection = Arc::new(AgentConnection::spawn(
            definition,
            Arc::clone(&self.gate),
            self.events.clone(),
        )?);
        let initialized = match connection.initialize().await {
            Ok(initialized) => initialized,
            Err(error) => {
                connection.stop().await;
                return Err(error);
            }
        };
        self.running.insert(
            provider.to_owned(),
            Running {
                connection: Arc::clone(&connection),
                initialized,
                last_used: now,
            },
        );
        Ok(connection)
    }

    pub fn is_running(&self, provider: &str) -> bool {
        self.running.contains_key(provider)
    }

    pub fn initialize_response(&self, provider: &str) -> Option<&acp::InitializeResponse> {
        self.running
            .get(provider)
            .map(|running| &running.initialized)
    }

    /// Stops agents unused for the idle time. A busy agent counts as used now.
    pub async fn stop_idle(&mut self, now: Instant) -> Vec<String> {
        let mut idle = Vec::new();
        for (provider, running) in &mut self.running {
            if running.connection.is_busy() {
                running.last_used = now;
            } else if now.saturating_duration_since(running.last_used) >= self.idle_stop {
                idle.push(provider.clone());
            }
        }
        for provider in &idle {
            self.stop(provider).await;
        }
        idle
    }

    pub async fn stop(&mut self, provider: &str) {
        if let Some(running) = self.running.remove(provider) {
            running.connection.stop().await;
        }
    }

    pub async fn stop_all(&mut self) {
        let providers: Vec<String> = self.running.keys().cloned().collect();
        for provider in providers {
            self.stop(&provider).await;
        }
    }

    /// CPU and memory of every running agent process.
    pub fn sample(&mut self, now: Instant) -> Vec<ProcessSample> {
        let targets: Vec<(String, u32)> = self
            .running
            .iter()
            .filter_map(|(provider, running)| {
                running.connection.pid().map(|pid| (provider.clone(), pid))
            })
            .collect();
        self.sampler.sample(&targets, now)
    }
}
