//! Referat's engine for Nvidia graphics cards, installed where Referat itself puts it and with the
//! same record, so whichever app comes first has fetched it for both.
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::time::Duration;

use harness_contracts::LargeSpeech;
use serde_json::json;
use sha2::{Digest, Sha256};

pub const PACKAGE: &str = "https://github.com/sockulags/referat/releases/latest/download/referat-dictation-gpu-win-x64.zip";
/// The package is 655 MB. More than this is something else.
pub const PACKAGE_LIMIT: u64 = 2_000_000_000;
/// KB-Whisper large, as the engine downloads it.
const MODEL_SIZE: u64 = 3_092_000_000;
const FOLDER: &str = "dictation-gpu";
const PROGRAM: &str = "viska-engine.exe";
/// Referat reads the checksum here to see whether its own release has a newer engine.
const RECORD: &str = "referat-component.json";

/// The folder both apps use.
pub struct Shared(PathBuf);

impl Shared {
    pub fn open() -> Option<Self> {
        super::root().map(Self)
    }

    pub fn has_engine(&self) -> bool {
        self.0.join(FOLDER).join(PROGRAM).is_file()
    }

    fn model(&self) -> PathBuf {
        self.0.join("models/hub/models--KBLab--kb-whisper-large")
    }

    fn has_model(&self) -> bool {
        // A file is in a snapshot only when all of it has arrived.
        files(&self.model().join("snapshots"))
            .any(|snapshot| snapshot.path().join("model.bin").is_file())
    }

    fn state(&self, graphics: bool) -> LargeSpeech {
        if self.has_engine() && self.has_model() {
            LargeSpeech::Installed
        } else if graphics {
            LargeSpeech::Missing
        } else {
            LargeSpeech::Unsupported
        }
    }

    /// How much of the model has arrived, in percent.
    pub fn model_percent(&self) -> u8 {
        let bytes = files(&self.model().join("blobs"))
            .filter_map(|file| file.metadata().ok())
            .map(|file| file.len())
            .sum();
        percent(bytes, MODEL_SIZE)
    }

    /// Where the package goes while it downloads. One name, so a broken download is written over.
    pub fn archive(&self) -> io::Result<PathBuf> {
        fs::create_dir_all(&self.0)?;
        Ok(self.0.join("squad-dictation-gpu.zip"))
    }

    /// Checks the package against its checksum file and puts the engine in place.
    pub fn install(&self, archive: &Path, checksum: &str) -> Result<(), String> {
        let expected = checksum
            .split_whitespace()
            .next()
            .unwrap_or_default()
            .to_ascii_lowercase();
        let failed = |error: io::Error| format!("The engine could not be installed: {error}");
        let mut hash = Sha256::new();
        let mut package = File::open(archive).map_err(failed)?;
        let mut part = vec![0; 1 << 20];
        loop {
            match package.read(&mut part).map_err(failed)? {
                0 => break,
                read => hash.update(&part[..read]),
            }
        }
        drop(package);
        let actual: String = hash
            .finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        if actual != expected {
            return Err("The downloaded engine did not match its checksum. Try again.".into());
        }
        let staging = tempfile::Builder::new()
            .prefix("squad-dictation-gpu-")
            .tempdir_in(&self.0)
            .map_err(failed)?;
        let fresh = staging.path().join(FOLDER);
        zip::ZipArchive::new(File::open(archive).map_err(failed)?)
            .and_then(|mut package| package.extract(&fresh))
            .map_err(|error| format!("The engine could not be unpacked: {error}"))?;
        if !fresh.join(PROGRAM).is_file() {
            return Err("The downloaded package has no speech engine in it.".into());
        }
        fs::write(fresh.join(RECORD), json!({"sha256": expected}).to_string()).map_err(failed)?;
        self.place(&fresh).map_err(failed)
    }

    fn place(&self, fresh: &Path) -> io::Result<()> {
        let target = self.0.join(FOLDER);
        for tries in 0.. {
            // Referat may have finished first. Its engine may be running, so it stays.
            if self.has_engine() {
                return Ok(());
            }
            if target.exists() {
                // Without the program it is what an interrupted removal left.
                fs::remove_dir_all(&target)?;
            }
            match fs::rename(fresh, &target) {
                Ok(()) => return Ok(()),
                Err(error) if tries >= 5 => return Err(error),
                // Windows Defender holds new files for a moment.
                Err(_) => std::thread::sleep(Duration::from_millis(500)),
            }
        }
        Ok(())
    }
}

pub fn percent(bytes: u64, of: u64) -> u8 {
    u8::try_from(bytes.saturating_mul(100) / of.max(1)).map_or(99, |percent| percent.min(99))
}

/// Whether KB-Whisper large can be used here, or installed.
pub fn large() -> LargeSpeech {
    // The driver puts this file there. The engine needs it.
    let graphics = std::env::var_os("SystemRoot")
        .is_some_and(|windows| Path::new(&windows).join("System32/nvcuda.dll").is_file());
    Shared::open().map_or(LargeSpeech::Unsupported, |shared| shared.state(graphics))
}

fn files(folder: &Path) -> impl Iterator<Item = fs::DirEntry> {
    fs::read_dir(folder).into_iter().flatten().flatten()
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use super::*;

    fn package(at: &Path, name: &str) -> String {
        let mut zip = zip::ZipWriter::new(File::create(at).unwrap());
        zip.start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(b"engine").unwrap();
        zip.finish().unwrap();
        let sum = Sha256::digest(fs::read(at).unwrap());
        let sum: String = sum.iter().map(|byte| format!("{byte:02X}")).collect();
        format!("{sum}  referat-dictation-gpu-win-x64.zip\r\n")
    }

    #[test]
    fn the_engine_and_model_are_where_referat_looks() {
        let folder = tempfile::tempdir().unwrap();
        let shared = Shared(folder.path().join("local-ai"));
        assert_eq!(shared.state(false), LargeSpeech::Unsupported);
        assert_eq!(shared.state(true), LargeSpeech::Missing);
        let archive = shared.archive().unwrap();
        let sum = package(&archive, PROGRAM);
        // What an interrupted removal left.
        fs::create_dir_all(shared.0.join(FOLDER).join("_internal")).unwrap();
        shared.install(&archive, &sum).unwrap();
        let engine = shared.0.join("dictation-gpu");
        assert_eq!(fs::read(engine.join(PROGRAM)).unwrap(), b"engine");
        assert!(!engine.join("_internal").exists());
        let record: serde_json::Value =
            serde_json::from_slice(&fs::read(engine.join(RECORD)).unwrap()).unwrap();
        assert_eq!(record["sha256"], sum[..64].to_ascii_lowercase());
        assert_eq!(
            files(&shared.0).count(),
            2,
            "nothing is left but the package"
        );

        assert_eq!(shared.state(true), LargeSpeech::Missing);
        let snapshot = shared.model().join("snapshots/1");
        fs::create_dir_all(&snapshot).unwrap();
        fs::write(snapshot.join("model.bin"), "").unwrap();
        assert_eq!(shared.state(true), LargeSpeech::Installed);
    }

    #[test]
    fn a_wrong_package_changes_nothing_and_a_working_engine_stays() {
        let folder = tempfile::tempdir().unwrap();
        let shared = Shared(folder.path().into());
        let archive = shared.archive().unwrap();
        package(&archive, PROGRAM);
        assert!(
            shared
                .install(&archive, &"0".repeat(64))
                .unwrap_err()
                .contains("checksum")
        );
        assert!(
            shared
                .install(&archive, "")
                .unwrap_err()
                .contains("checksum")
        );
        let sum = package(&archive, "other.exe");
        assert!(
            shared
                .install(&archive, &sum)
                .unwrap_err()
                .contains("no speech engine")
        );
        assert_eq!(files(&shared.0).count(), 1);

        fs::create_dir(shared.0.join(FOLDER)).unwrap();
        fs::write(shared.0.join(FOLDER).join(PROGRAM), "Referat's").unwrap();
        let sum = package(&archive, PROGRAM);
        shared.install(&archive, &sum).unwrap();
        let kept = fs::read(shared.0.join(FOLDER).join(PROGRAM)).unwrap();
        assert_eq!(kept, b"Referat's");
    }

    #[test]
    fn the_model_is_never_done_before_the_engine_says_so() {
        assert_eq!(percent(0, MODEL_SIZE), 0);
        assert_eq!(percent(MODEL_SIZE / 2, MODEL_SIZE), 50);
        assert_eq!(percent(MODEL_SIZE * 9, MODEL_SIZE), 99);
        assert_eq!(percent(1, 0), 99);
    }
}
