use std::path::{Path, PathBuf};
use std::process::ExitCode;

use harness_contracts::{CapabilityMatrix, ProviderDefinition, VERSION};
use harness_core::mcp::McpServer;
use harness_core::{matrix, paths, probe, providers, release, settings};

const USAGE: &str = "usage:
  harness --version
  harness probe [claude|codex|gemini|<id>...|all] [--providers <file>] [--out <file>]
  harness release check
  harness release prepare <version>
  harness release verify <version> [--repo <owner/name>] [--public-key <file>]";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("--version" | "-V") => {
            println!("harness {VERSION}");
            ExitCode::SUCCESS
        }
        Some("probe") => run_probe(&args[1..]),
        Some("release") => run_release(&args[1..]),
        _ => {
            eprintln!("{USAGE}");
            ExitCode::from(2)
        }
    }
}

struct ProbeArgs {
    providers: Vec<String>,
    providers_file: Option<PathBuf>,
    out: PathBuf,
}

fn parse_probe(args: &[String]) -> Result<ProbeArgs, String> {
    let mut parsed = ProbeArgs {
        providers: Vec::new(),
        providers_file: None,
        out: PathBuf::from("docs").join("acp-capabilities.md"),
    };
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--providers" => {
                let value = args.next().ok_or("--providers needs a file")?;
                parsed.providers_file = Some(PathBuf::from(value));
            }
            "--out" => {
                let value = args.next().ok_or("--out needs a file")?;
                parsed.out = PathBuf::from(value);
            }
            flag if flag.starts_with("--") => return Err(format!("unknown option {flag}")),
            provider => parsed.providers.push(provider.to_owned()),
        }
    }
    if parsed.providers.is_empty() {
        parsed.providers.push("all".into());
    }
    Ok(parsed)
}

fn load_providers(file: Option<&PathBuf>) -> Result<Vec<ProviderDefinition>, String> {
    let overrides = match file {
        Some(path) => {
            let text = std::fs::read_to_string(path)
                .map_err(|error| format!("could not read {}: {error}", path.display()))?;
            serde_json::from_str(&text)
                .map_err(|error| format!("{} is not a provider list: {error}", path.display()))?
        }
        None => Vec::new(),
    };
    Ok(providers::merge(overrides))
}

fn run_probe(args: &[String]) -> ExitCode {
    let parsed = match parse_probe(args) {
        Ok(parsed) => parsed,
        Err(error) => {
            eprintln!("{error}\n{USAGE}");
            return ExitCode::from(2);
        }
    };
    let known = match load_providers(parsed.providers_file.as_ref()) {
        Ok(known) => known,
        Err(error) => {
            eprintln!("{error}");
            return ExitCode::from(2);
        }
    };
    let selected: Vec<ProviderDefinition> = if parsed.providers.iter().any(|id| id == "all") {
        known
    } else {
        let mut selected = Vec::new();
        for id in &parsed.providers {
            match known.iter().find(|provider| &provider.id == id) {
                Some(provider) => selected.push(provider.clone()),
                None => {
                    eprintln!("no provider named `{id}`");
                    return ExitCode::from(2);
                }
            }
        }
        selected
    };

    let runtime = match tokio::runtime::Runtime::new() {
        Ok(runtime) => runtime,
        Err(error) => {
            eprintln!("could not start the async runtime: {error}");
            return ExitCode::FAILURE;
        }
    };
    let settings = match settings::load() {
        Ok(settings) => settings,
        Err(error) => {
            eprintln!("{error}");
            return ExitCode::FAILURE;
        }
    };
    let log = |line: &str| eprintln!("{line}");
    let reports = runtime.block_on(async {
        let mcp = McpServer::start(&settings.mcp)
            .await
            .map_err(|error| format!("could not start the MCP server: {error}"))?;
        let mut reports = Vec::new();
        for provider in &selected {
            reports.push(probe::probe_provider(provider, &settings.probe, &mcp, &log).await);
        }
        Ok::<_, String>(reports)
    });
    let reports = match reports {
        Ok(reports) => reports,
        Err(error) => {
            eprintln!("{error}");
            return ExitCode::FAILURE;
        }
    };

    let capability = CapabilityMatrix {
        date: matrix::today(),
        os: std::env::consts::OS.into(),
        harness_version: VERSION.into(),
        providers: reports,
    };
    if let Err(error) = write_outputs(&parsed.out, &capability) {
        eprintln!("{error}");
        return ExitCode::FAILURE;
    }
    println!("wrote {}", parsed.out.display());
    if let Some(latest) = paths::latest_probe() {
        match write_json(&latest, &capability) {
            Ok(()) => println!("the app now shows this probe ({})", latest.display()),
            Err(error) => eprintln!("{error}"),
        }
    }
    ExitCode::SUCCESS
}

/// Writes the Markdown matrix and, next to it, the same data as JSON for the app.
fn write_outputs(out: &PathBuf, capability: &CapabilityMatrix) -> Result<(), String> {
    if let Some(parent) = out.parent().filter(|parent| !parent.as_os_str().is_empty()) {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("could not create {}: {error}", parent.display()))?;
    }
    std::fs::write(out, matrix::render(capability))
        .map_err(|error| format!("could not write {}: {error}", out.display()))?;
    write_json(&out.with_extension("json"), capability)
}

fn write_json(path: &Path, capability: &CapabilityMatrix) -> Result<(), String> {
    if let Some(parent) = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
    {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("could not create {}: {error}", parent.display()))?;
    }
    let json = serde_json::to_string_pretty(capability)
        .map_err(|error| format!("could not encode the matrix: {error}"))?;
    std::fs::write(path, json + "\n")
        .map_err(|error| format!("could not write {}: {error}", path.display()))
}

fn fail(message: impl std::fmt::Display) -> ExitCode {
    eprintln!("{message}");
    ExitCode::FAILURE
}

fn run_release(args: &[String]) -> ExitCode {
    let root = PathBuf::from(".");
    match (args.first().map(String::as_str), args.get(1)) {
        (Some("check"), None) => match release::check(&root) {
            Ok(version) => {
                println!("every manifest says {version}");
                ExitCode::SUCCESS
            }
            Err(error) => fail(error),
        },
        (Some("prepare"), Some(version)) => match release::prepare(&root, version) {
            Ok(()) => {
                println!("set {version} in {}", release::VERSIONED_FILES.join(", "));
                ExitCode::SUCCESS
            }
            Err(error) => fail(error),
        },
        (Some("verify"), Some(version)) => verify_release(version, &args[2..]),
        _ => {
            eprintln!("{USAGE}");
            ExitCode::from(2)
        }
    }
}

fn verify_release(version: &str, args: &[String]) -> ExitCode {
    let mut repo = std::env::var("GITHUB_REPOSITORY").ok();
    let mut key = std::env::var("HARNESS_UPDATER_PUBKEY").ok();
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        match (arg.as_str(), args.next()) {
            ("--repo", Some(value)) => repo = Some(value.clone()),
            ("--public-key", Some(file)) => match std::fs::read_to_string(file) {
                Ok(text) => key = Some(text.trim().to_owned()),
                Err(error) => return fail(format!("could not read {file}: {error}")),
            },
            _ => {
                eprintln!("{USAGE}");
                return ExitCode::from(2);
            }
        }
    }
    let Some(repo) = repo else {
        return fail("name the repository with --repo or GITHUB_REPOSITORY");
    };
    let Some(key) = key.filter(|key| !key.is_empty()) else {
        return fail("give the app's public key with --public-key or HARNESS_UPDATER_PUBKEY");
    };
    let token = std::env::var("GITHUB_TOKEN").ok();
    let get = |url: &str, accept: &str| -> Result<Vec<u8>, String> {
        let mut request = ureq::get(url)
            .header("Accept", accept)
            .header("User-Agent", "harness-release-verify");
        if let Some(token) = &token {
            request = request.header("Authorization", &format!("Bearer {token}"));
        }
        request
            .call()
            .map_err(|error| format!("{url}: {error}"))?
            .body_mut()
            .with_config()
            .limit(1 << 30)
            .read_to_vec()
            .map_err(|error| format!("{url}: {error}"))
    };
    let latest = match get(
        &format!("https://api.github.com/repos/{repo}/releases/latest"),
        "application/vnd.github+json",
    )
    .and_then(|bytes| {
        serde_json::from_slice::<serde_json::Value>(&bytes).map_err(|e| e.to_string())
    }) {
        Ok(latest) => latest,
        Err(error) => return fail(error),
    };
    let asset = |name: &str| -> Result<Vec<u8>, String> {
        let url = latest["assets"]
            .as_array()
            .and_then(|assets| assets.iter().find(|asset| asset["name"] == name))
            .and_then(|asset| asset["url"].as_str())
            .ok_or_else(|| format!("the latest release has no {name}"))?;
        get(url, "application/octet-stream")
    };
    let downloaded = asset("latest.json")
        .and_then(|manifest| Ok((manifest, asset(&release::installer_name(version))?)));
    let (manifest, installer) = match downloaded {
        Ok(downloaded) => downloaded,
        Err(error) => return fail(error),
    };
    let published = release::Published {
        latest_release: &latest,
        manifest: &manifest,
        installer: &installer,
    };
    match release::verify(version, &key, &published) {
        Ok(passed) => {
            for line in passed {
                println!("ok: {line}");
            }
            ExitCode::SUCCESS
        }
        Err(error) => fail(error),
    }
}
