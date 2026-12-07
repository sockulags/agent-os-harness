use std::path::{Path, PathBuf};
use std::process::ExitCode;

use harness_contracts::{CapabilityMatrix, ProbeSettings, ProviderDefinition, VERSION};
use harness_core::{matrix, paths, probe, providers};

const USAGE: &str = "usage:
  harness --version
  harness probe [claude|codex|gemini|<id>...|all] [--providers <file>] [--out <file>]";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("--version" | "-V") => {
            println!("harness {VERSION}");
            ExitCode::SUCCESS
        }
        Some("probe") => run_probe(&args[1..]),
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
    let settings = ProbeSettings::default();
    let log = |line: &str| eprintln!("{line}");
    let reports = runtime.block_on(async {
        let mut reports = Vec::new();
        for provider in &selected {
            reports.push(probe::probe_provider(provider, &settings, &log).await);
        }
        reports
    });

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
