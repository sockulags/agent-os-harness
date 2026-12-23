//! Puts provider reports into a matrix and saves it.
use super::*;

/// Probes each provider in turn and puts the reports in one matrix.
pub async fn probe_all(
    providers: &[ProviderDefinition],
    settings: &ProbeSettings,
    mcp: &McpServer,
    log: &(dyn Fn(&str) + Send + Sync),
) -> CapabilityMatrix {
    let mut reports = Vec::new();
    for provider in providers {
        reports.push(probe_provider(provider, settings, mcp, log).await);
    }
    CapabilityMatrix {
        date: crate::matrix::today(),
        os: std::env::consts::OS.into(),
        harness_version: VERSION.into(),
        providers: reports,
    }
}

/// Spec 65: puts one provider's fresh report into the last matrix, in the order Harness knows the
/// providers, and dates the matrix today. The other providers keep what they had.
pub fn with_report(
    previous: Option<CapabilityMatrix>,
    report: ProviderReport,
    order: &[ProviderDefinition],
) -> CapabilityMatrix {
    let mut reports = previous.map(|matrix| matrix.providers).unwrap_or_default();
    match reports
        .iter_mut()
        .find(|known| known.provider == report.provider)
    {
        Some(known) => *known = report,
        None => reports.push(report),
    }
    let rank = |id: &str| {
        order
            .iter()
            .position(|definition| definition.id == id)
            .unwrap_or(usize::MAX)
    };
    reports.sort_by_key(|known| rank(&known.provider));
    CapabilityMatrix {
        date: crate::matrix::today(),
        os: std::env::consts::OS.into(),
        harness_version: VERSION.into(),
        providers: reports,
    }
}

/// Writes the matrix to `path` as JSON, creating the folder.
pub fn write_json(path: &Path, capability: &CapabilityMatrix) -> Result<(), String> {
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

/// Saves the matrix where the app reads the latest probe.
pub fn save_latest(capability: &CapabilityMatrix) -> Result<PathBuf, String> {
    let latest = crate::paths::latest_probe().ok_or("no home folder for Harness")?;
    write_json(&latest, capability)?;
    Ok(latest)
}
