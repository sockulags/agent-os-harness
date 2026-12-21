//! A single desktop profile can ask for its global settings several times per
//! admission. Read on every request. Only reuse parsing of identical bytes.
use super::*;

const MAX_BYTES: usize = 64 * 1024;

#[derive(Default)]
pub struct SettingsReader {
    last: Option<(String, Settings)>,
}

impl SettingsReader {
    pub fn load(&mut self, path: &Path) -> Result<Settings, String> {
        let text = read_text(path)?;
        if let (Some((previous, settings)), Some(current)) = (&self.last, &text)
            && previous == current
        {
            return Ok(settings.clone());
        }
        self.last = None;
        let settings = parse(decode(path, text.as_deref())?, path)?;
        if let Some(text) = text
            && text.capacity() <= MAX_BYTES
        {
            self.last = Some((text, settings.clone()));
        }
        Ok(settings)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn always_reload_global_policy_even_when_file_length_and_time_match() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("settings.json");
        let mut reader = SettingsReader::default();
        std::fs::write(&path, r#"{"roles":{"allowedProviders":["a"]}}"#).unwrap();
        let modified = path.metadata().unwrap().modified().unwrap();
        let mut first = reader.load(&path).unwrap();
        first.roles.allowed_providers = None;
        assert_ne!(reader.load(&path).unwrap(), first);
        assert_eq!(reader.load(&path), load_from(&path));
        assert!(reader.last.is_some());
        std::fs::write(&path, r#"{"roles":{"allowedProviders":["b"]}}"#).unwrap();
        std::fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(modified)
            .unwrap();
        let second = reader.load(&path).unwrap();
        assert!(check_provider(&second, "a").is_err());
        assert!(check_provider(&second, "b").is_ok());
        for invalid in [r#"{"roles":{"allowedProviders":["b","b"]}}"#, "{"] {
            std::fs::write(&path, invalid).unwrap();
            assert_eq!(reader.load(&path), load_from(&path));
            assert!(reader.load(&path).is_err());
        }
        std::fs::write(&path, format!("{{}}{}", " ".repeat(MAX_BYTES))).unwrap();
        assert_eq!(reader.load(&path), load_from(&path));
        assert!(reader.last.is_none());
        std::fs::write(&path, r#"{"roles":{"allowedProviders":[]}}"#).unwrap();
        assert!(check_provider(&reader.load(&path).unwrap(), "b").is_err());
        std::fs::remove_file(&path).unwrap();
        assert_eq!(reader.load(&path), load_from(&path));
        assert!(reader.last.is_none());
        std::fs::create_dir(&path).unwrap();
        assert!(reader.load(&path).is_err());
    }
}

#[test]
#[ignore = "measure parsing separately from the complete checkout benchmark"]
fn measure_settings_reload() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("settings.json");
    let mut settings = Settings::default();
    settings.threads.max_parallel = 3;
    std::fs::write(&path, serde_json::to_vec(&settings).unwrap()).unwrap();
    let mut reader = SettingsReader::default();
    for round in 0..23 {
        for cached in [round % 2 == 0, round % 2 != 0] {
            let start = std::time::Instant::now();
            for _ in 0..90 {
                let read = if cached {
                    reader.load(&path)
                } else {
                    load_from(&path)
                };
                assert_eq!(read.unwrap(), settings);
            }
            println!("RELOAD {round} {cached} {}", start.elapsed().as_nanos());
        }
    }
}
