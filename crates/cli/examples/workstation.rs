use harness_contracts::{CapabilityMatrix, Settings, ThreadEvent};
use harness_core::{
    mcp::McpServer,
    providers,
    session::{SessionDeps, ThreadSession},
};
use std::{
    path::PathBuf,
    sync::Arc,
    time::{Duration, Instant},
};

fn messages(deps: &SessionDeps, thread: &ThreadSession) -> Vec<String> {
    deps.store()
        .open(&thread.id())
        .unwrap()
        .replay()
        .unwrap()
        .into_iter()
        .filter_map(|row| match row.event {
            ThreadEvent::AgentMessage { text } => Some(text),
            _ => None,
        })
        .collect()
}

#[tokio::main]
async fn main() {
    if std::env::args().nth(1).as_deref() != Some("--live") {
        eprintln!("Pass --live to send two requests each to signed-in Codex and Claude accounts.");
        std::process::exit(2);
    }
    let root = PathBuf::from(std::env::var_os("HARNESS_HOME").unwrap());
    assert!(root.is_absolute() && !root.exists());
    assert!(matches!(
        std::env::var("HARNESS_CRAB_MODE").as_deref(),
        Ok("manual" | "auto")
    ));
    let read = |id: &str| -> CapabilityMatrix {
        serde_json::from_slice(&std::fs::read(std::env::var_os(id).unwrap()).unwrap()).unwrap()
    };
    let mut probe = read("CODEX_REPORT");
    probe.providers.extend(read("CLAUDE_REPORT").providers);
    let mut settings = Settings::default();
    settings.agents.idle_stop_seconds = 10;
    let deps = SessionDeps {
        legacy_workflow: false,
        home: root,
        mcp: Arc::new(McpServer::start(&settings.mcp).await.unwrap()),
        settings,
        providers: providers::builtin(),
        probe: Some(probe),
        notify: None,
        live: None,
    };
    let start = Instant::now();
    let a = "Review a Windows benchmark. Four server processes use 83.85 MiB private together. One shared server uses 20.96 MiB. Clients separately use 80.56 vs 80.49 MiB. Calculate the server-only and combined reductions and explain one limitation in two sentences. Start with FIELD37. Use no tools and do not modify files.";
    let b = "Review a Windows CPU benchmark. Manual execution of 5 jobs uses 3.938 seconds of CPU. The same 5 jobs via a queue use 4.154. Calculate the overhead and give one measurement caveat in two sentences. Start with FIELD52. Use no tools and do not modify files.";
    let (left, right) = tokio::join!(
        ThreadSession::start(deps.clone(), "codex", None, a),
        ThreadSession::start(deps.clone(), "claude", None, b)
    );
    let (mut left, la) = left.unwrap();
    let (mut right, ra) = right.unwrap();
    assert_ne!(left.id(), right.id());
    for (thread, turn, tag) in [(&left, la, "FIELD37"), (&right, ra, "FIELD52")] {
        assert_eq!(turn.stop_reason, "end_turn");
        assert!(thread.agent_running());
        assert!(messages(&deps, thread).join("").contains(tag));
    }
    println!("both first turns verified after {:?}", start.elapsed());
    tokio::time::sleep(Duration::from_secs(11)).await;
    let now = Instant::now();
    assert_eq!(
        tokio::join!(left.stop_if_idle(now), right.stop_if_idle(now)),
        (true, true)
    );
    assert!(!left.agent_running() && !right.agent_running());
    println!("both idle agents stopped after {:?}", start.elapsed());
    tokio::time::sleep(Duration::from_secs(4)).await;
    let next = "Return only the FIELD identifier from the previous request in this thread. Do not use tools.";
    let (l, r) = tokio::join!(left.send(next), right.send(next));
    for (thread, turn, tag) in [(&left, l, "FIELD37"), (&right, r, "FIELD52")] {
        assert_eq!(turn.unwrap().stop_reason, "end_turn");
        let replies = messages(&deps, thread);
        assert!(replies.len() >= 2);
        // An ACP adapter may prepend a diagnostic to the assistant message.
        let mut lines = replies.last().unwrap().trim().lines().rev();
        assert_eq!(lines.next(), Some(tag));
        for line in lines.filter(|line| !line.trim().is_empty()) {
            assert!(line.starts_with("Warning: ") && !line.contains("FIELD"));
            println!("provider warning preceded the verified identifier");
        }
    }
    println!("independent resumes verified after {:?}", start.elapsed());
    tokio::time::sleep(Duration::from_secs(11)).await;
    let now = Instant::now();
    assert_eq!(
        tokio::join!(left.stop_if_idle(now), right.stop_if_idle(now)),
        (true, true)
    );
}
