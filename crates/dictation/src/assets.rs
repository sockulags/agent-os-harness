//! Only model weights cross the network. The desktop supplies its HTTPS client.
//! The compressed bytes are verified both on download and on every cold load.
use flate2::read::GzDecoder;
use harness_contracts::DictationLanguage;
use sha2::{Digest, Sha256};
use std::fmt::Write as _;
use std::io::{Read, Write};
use std::path::Path;
use tinyasr::{Files, Models};

const BASE: &str = "https://raw.githubusercontent.com/dkaraush/tinyasr/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/models/";
// Made from KBLab/kb-whisper-small with whisper.cpp's q4_k. KBLab publishes no file this small.
const KB_BASE: &str =
    "https://github.com/sockulags/agent-os-harness/releases/download/kb-whisper-small-q4k-1/";
const LIMIT: u64 = 48 * 1024 * 1024;
const KB_LIMIT: u64 = 160 * 1024 * 1024;
const CACHE_ERROR: &str = "Could not save the speech model. Check the available disk space.";
const INVALID: &str = "Could not verify the speech model. Download it again.";

struct Asset {
    base: &'static str,
    limit: u64,
    name: &'static str,
    sha256: &'static str,
}

const SV: Asset = Asset {
    base: BASE,
    limit: LIMIT,
    name: "nl-sv-no-da-is-af.tzf.gz",
    sha256: "f3953e13b986071c11fc333ae6d9ca973fc0a67e9364fb5203e4ac7082e8d234",
};
const EN: Asset = Asset {
    base: BASE,
    limit: LIMIT,
    name: "en-ru-uk.tzf.gz",
    sha256: "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53",
};
const KB_SMALL: Asset = Asset {
    base: KB_BASE,
    limit: KB_LIMIT,
    name: "kb-whisper-small-q4_k.bin",
    sha256: "4524a75fcade468d863b0e78d79d9c79c5054369f0a73af3d8a9ad16c891f0b9",
};
const VAD: Asset = Asset {
    base: BASE,
    limit: LIMIT,
    name: "silero_vad.onnx.gz",
    sha256: "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
};

impl Asset {
    fn valid(&self, bytes: &[u8]) -> bool {
        let mut digest = String::with_capacity(64);
        for byte in Sha256::digest(bytes) {
            write!(digest, "{byte:02x}").unwrap();
        }
        digest == self.sha256
    }

    /// The verified file, downloaded when it is missing or damaged.
    fn file(&self, root: &Path, fetch: &super::Fetch) -> Result<Vec<u8>, String> {
        let path = root.join(self.name);
        let mut bytes = Vec::new();
        if let Ok(file) = std::fs::File::open(&path) {
            file.take(self.limit)
                .read_to_end(&mut bytes)
                .map_err(|_| CACHE_ERROR)?;
        }
        if !self.valid(&bytes) {
            bytes = fetch(&format!("{}{}", self.base, self.name), self.limit)?;
            if !self.valid(&bytes) {
                return Err(INVALID.into());
            }
            std::fs::create_dir_all(root).map_err(|_| CACHE_ERROR)?;
            let mut tmp = tempfile::NamedTempFile::new_in(root).map_err(|_| CACHE_ERROR)?;
            tmp.write_all(&bytes).map_err(|_| CACHE_ERROR)?;
            tmp.persist(&path).map_err(|_| CACHE_ERROR)?;
        }
        Ok(bytes)
    }

    fn unpack(&self, root: &Path, fetch: &super::Fetch) -> Result<Vec<u8>, String> {
        let bytes = self.file(root, fetch)?;
        let mut raw = Vec::new();
        GzDecoder::new(bytes.as_slice())
            .take(self.limit)
            .read_to_end(&mut raw)
            .map_err(|_| INVALID)?;
        Ok(raw)
    }
}

pub fn load(
    root: &Path,
    language: DictationLanguage,
    fetch: &super::Fetch,
) -> Result<Models, String> {
    let recognizer = match language {
        DictationLanguage::Sv => SV,
        DictationLanguage::En => EN,
    };
    let asr = recognizer.unpack(root, fetch)?;
    let vad = VAD.unpack(root, fetch)?;
    let mut models = Models::load(Files {
        asr: &asr,
        vad: &vad,
    })
    .map_err(str::to_owned)?;
    models.set_threads(super::threads());
    Ok(models)
}

pub fn kb_whisper(root: &Path, fetch: &super::Fetch) -> Result<Vec<u8>, String> {
    KB_SMALL.file(root, fetch)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_a_corrupt_cache_and_never_installs_a_bad_download() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join(SV.name);
        std::fs::write(&file, b"damaged").unwrap();
        let result = SV.unpack(root.path(), &|url, _| {
            assert_eq!(url, format!("{BASE}{}", SV.name));
            Ok(b"truncated".to_vec())
        });
        assert_eq!(result.unwrap_err(), INVALID);
        assert_eq!(std::fs::read(file).unwrap(), b"damaged");
    }
}
