//! Optional workstation test. Run alone with a private CrabOS queue.
use crate::checks::Checks;
use harness_contracts::ChecksSettings;
use std::{path::PathBuf, time::Duration};

#[tokio::test]
#[ignore = "requires CrabOS 1.25, Node, and a disposable CRAB_HOME"]
async fn six_readers_share_one_service() {
    let env = |key| PathBuf::from(std::env::var_os(key).unwrap());
    assert_eq!(std::env::var("HARNESS_CRAB_MODE").unwrap(), "auto");
    let queue = env("CRAB_HOME");
    assert!(queue.is_absolute() && !queue.exists(), "use a new queue");
    let crab = env("HARNESS_CRAB_EXE");
    if std::env::var("HARNESS_CRAB_SESSION_MCP").as_deref() == Ok("1") {
        let id = "t20261220214500-abcd1234-1";
        let servers = crate::crab::servers(&[], harness_contracts::McpTarget::Main, id).unwrap();
        let server = serde_json::to_value(&servers[0]).unwrap();
        assert_eq!(
            server["args"],
            serde_json::json!(["mcp", "--session", "--thread", id])
        );
        assert_eq!(server["env"][0]["value"], queue.to_str().unwrap());
        let sharing = env("CRAB_PARALLEL").join("../../skills/crabos/SKILL.md");
        let skills = tempfile::tempdir().unwrap();
        let local = skills.path().join("skills/crabos");
        std::fs::create_dir_all(&local).unwrap();
        std::fs::copy(sharing, local.join("SKILL.md")).unwrap();
        for provider in ["codex", "claude"] {
            let catalog = crate::skills::Catalog::new(skills.path(), None, provider);
            assert!(
                catalog
                    .list()
                    .unwrap()
                    .iter()
                    .any(|skill| skill.name == "crabos" && skill.enabled)
            );
        }
    }
    assert!(crab.is_absolute());
    let root = tempfile::tempdir().unwrap();
    let dir = root.path();
    let signals = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    std::fs::write(
        dir.join("notify"),
        signals.local_addr().unwrap().port().to_string(),
    )
    .unwrap();
    for file in ["compose.yaml", "message.txt", "server.cjs"] {
        std::fs::copy(env("CRAB_PARALLEL").join(file), dir.join(file)).unwrap();
    }
    std::fs::write(
        dir.join("read.cjs"),
        r#"const fs = require('node:fs')
const id = process.argv[2]
const expected = fs.readFileSync('message.txt','utf8').trim()
require('node:http').get('http://127.0.0.1:'+process.env.PORT, res => {
  let body = ''
  res.on('data', part => body += part)
  res.on('end', () => {
    const row = JSON.parse(body)
    if (res.statusCode !== 200 || row.message !== expected) process.exit(1)
    fs.writeFileSync(id+'.ready', String(row.server))
    require('node:net').connect(+fs.readFileSync('notify','utf8'),'127.0.0.1').end()
    const timer = setInterval(() => {
      if (!fs.existsSync('release')) return
      clearInterval(timer)
      console.log('done '+id)
    }, 25)
    setTimeout(() => process.exit(2), 30000).unref()
  })
})"#,
    )
    .unwrap();
    let cli = |args: &[&str]| {
        let result = std::process::Command::new(&crab)
            .args(args)
            .output()
            .unwrap();
        assert!(result.status.success(), "{result:?}");
        result.stdout
    };
    cli(&["limit", "1"]);
    let mut runs = Vec::new();
    let mut checks = Vec::new();
    for id in 0..6 {
        let mut settings = ChecksSettings::default();
        settings.commands.insert(
            "docs".into(),
            format!("crab compose exec --auto docs -- node read.cjs {id}"),
        );
        let check = Checks::new(settings, dir.into(), Duration::from_secs(45));
        let evidence = dir.join(format!("evidence-{id}"));
        checks.push(check.clone());
        runs.push(tokio::spawn(
            async move { check.run("docs", &evidence).await },
        ));
    }
    let ready = || {
        (0..6)
            .filter(|id| dir.join(format!("{id}.ready")).is_file())
            .collect::<Vec<usize>>()
    };
    let signals = &signals;
    let wait = |n| async move {
        tokio::time::timeout(Duration::from_secs(15), async {
            for _ in 0..n {
                signals.accept().await.unwrap();
            }
        })
        .await
        .unwrap()
    };
    wait(4).await;
    let first = ready();
    assert_eq!(first.len(), 4);
    let cancelled = first[0];
    checks[cancelled].cancel();
    wait(1).await;
    assert_eq!(ready().len(), 5);
    std::fs::write(dir.join("release"), "").unwrap();
    wait(1).await;
    for (id, run) in runs.into_iter().enumerate() {
        let outcome = run.await.unwrap();
        assert_eq!(outcome.is_error, id == cancelled, "{}", outcome.text);
        if id != cancelled {
            assert!(
                outcome.text.contains(&format!("done {id}")),
                "{}",
                outcome.text
            );
        }
    }
    let servers: std::collections::HashSet<_> = (0..6)
        .map(|id| std::fs::read_to_string(dir.join(format!("{id}.ready"))).unwrap())
        .collect();
    assert_eq!(servers.len(), 1);
    // A final unrelated job cannot run until the shared supervisor releases the only slot.
    cli(&["exec", "--timeout", "15", "--", "node", "--version"]);
    let rows: serde_json::Value = serde_json::from_slice(&cli(&["status", "--json"])).unwrap();
    assert!(rows["jobs"].as_array().unwrap().is_empty());
}
