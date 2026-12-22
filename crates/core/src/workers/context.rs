use super::*;

impl WorkerContext {
    pub(super) fn servers(
        &self,
        tools: &crate::mcp::McpSession,
        settings: &Settings,
        role: Role,
        aside: bool,
    ) -> Result<Vec<acp::McpServer>, String> {
        let mut servers = vec![self.mcp.acp_server(tools)];
        if !aside {
            servers.extend(crate::crab::servers(
                &settings.mcp_servers,
                role.into(),
                &self.thread_id,
            )?);
        }
        Ok(servers)
    }
}

/// What every worker of one thread shares.
#[derive(Clone)]
pub struct WorkerContext {
    pub thread_id: String,
    pub global_settings: PathBuf,
    pub providers: Vec<ProviderDefinition>,
    pub probe: Option<CapabilityMatrix>,
    /// The thread's settings, with the project's file laid over the global ones.
    pub settings: Settings,
    /// The main agent's provider: roles without their own run there.
    pub main_provider: String,
    /// The thought level picked in the thread, kept current by its session.
    pub main_level: Arc<Mutex<Option<String>>>,
    /// The thread's project folder; workers other than builders work in it.
    pub project: PathBuf,
    pub work_skill: PathBuf,
    /// Where this thread's builders get their worktrees.
    pub worktrees: PathBuf,
    pub mcp: Arc<McpServer>,
    pub record: WorkerRecorder,
    pub worker_plan: Arc<WorkerPlan>,
    pub check_group: Arc<GroupCheck>,
    /// Puts a worker's question to Lucas on a card in the thread; none in tests.
    pub asker: Option<Arc<dyn Asker>>,
}
