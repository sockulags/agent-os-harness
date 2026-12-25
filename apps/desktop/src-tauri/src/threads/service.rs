//! Starts the thread service: the MCP server, the provider catalog and missing adapters.
use super::*;

impl Threads {
    /// Starts Harness's MCP server and reads what threads need.
    pub async fn start(app: AppHandle, settings: Settings) -> Result<Arc<Self>, String> {
        let home = paths::harness_home().ok_or("no home folder for Harness")?;
        let mcp = McpServer::start(&settings.mcp)
            .await
            .map_err(|error| format!("could not start the MCP server: {error}"))?;
        let install_app = app.clone();
        let live_app = app.clone();
        let notify: session::Notify = Arc::new(move |id: &str| {
            let _ = app.emit(CHANGED, id.to_owned());
            notice(&app, id);
            crate::projects::thread_changed(&app, id);
            if let Some(threads) = app.try_state::<Arc<Threads>>()
                && threads.deferred.any()
                && !threads.running(id)
            {
                threads.deferred.wake();
            }
            #[cfg(windows)]
            crate::background::schedule(&app);
        });
        let live: session::LiveNotify = Arc::new(move |id: &str, words: &LiveText| {
            let _ = live_app.emit(
                LIVE,
                ThreadLive {
                    id: id.to_owned(),
                    live: words.clone(),
                },
            );
        });
        let targets = read_providers(&home)?;
        let versions = Versions::load(&home, &targets, read_probe())?;
        let (providers, probe) = versions.snapshot(&targets);
        // Spec 72: npm adapters are installed once, in the background; until then npx runs them.
        let install_home = home.clone();
        let install_providers = versions.installation_targets(&targets);
        let threads = Arc::new(Self::new(
            SessionDeps {
                legacy_workflow: false,
                providers,
                home,
                settings,
                probe,
                mcp: Arc::new(mcp),
                notify: Some(notify),
                live: Some(live),
            },
            targets,
            versions,
        ));
        let service = threads.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let installed = |id| {
                let service = service.clone();
                let app = install_app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = service
                        .update_versions(&app, Some(id), Some(VersionAction::Background))
                        .await
                    {
                        harness_core::log::note(format!(
                            "Could not check the installed adapter: {error}"
                        ));
                    }
                });
            };
            for problem in harness_core::adapters::install_missing(
                &install_home,
                &install_providers,
                harness_core::adapters::install,
                installed,
            ) {
                harness_core::log::note(&problem);
            }
        });
        Ok(threads)
    }
}
