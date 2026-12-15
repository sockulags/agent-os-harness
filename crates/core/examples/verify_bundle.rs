use std::{env, fs, path::PathBuf};

use harness_core::{
    release::installer_name,
    update::{Manifest, WINDOWS_PLATFORM, verify},
};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = env::args().skip(1);
    let version = args.next().ok_or("missing version")?;
    let dir = PathBuf::from(args.next().ok_or("missing bundle directory")?);
    let repo = env::var("GITHUB_REPOSITORY")?;
    let key = env::var("HARNESS_UPDATER_PUBKEY")?;
    let manifest: Manifest = serde_json::from_slice(&fs::read(dir.join("latest.json"))?)?;
    let platform = manifest
        .platforms
        .get(WINDOWS_PLATFORM)
        .ok_or("missing Windows update")?;
    let name = installer_name(&version);
    let url = format!("https://github.com/{repo}/releases/download/v{version}/{name}");
    if manifest.version != version || platform.url != url {
        return Err("wrong version or installer URL in latest.json".into());
    }
    let signature = fs::read_to_string(dir.join(format!("{name}.sig")))?;
    if signature.trim() != platform.signature {
        return Err("signature asset and manifest disagree".into());
    }
    verify(
        &fs::read(dir.join(name))?,
        &platform.signature,
        &key,
        &version,
    )?;
    println!("Verified the signed Windows installer and update metadata for {version}");
    Ok(())
}
