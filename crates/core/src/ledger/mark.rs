//! What tells that a ledger is still the one a saved sidebar row was read from.
use std::hash::{DefaultHasher, Hash, Hasher};

use serde::{Deserialize, Serialize};

use super::{follow::CHECKED, *};

/// A ledger's size and when it was last written, without opening it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct LedgerMark {
    pub length: u64,
    /// Nanoseconds since 1970. None when the system does not say.
    pub modified: Option<u64>,
}

impl ThreadStore {
    /// A ledger that does not exist is empty.
    pub fn ledger_mark(&self, id: &str) -> Result<LedgerMark, LedgerError> {
        let path = self.thread_dir(id)?.join(LEDGER);
        match std::fs::metadata(&path) {
            Ok(metadata) => Ok(LedgerMark {
                length: metadata.len(),
                modified: metadata
                    .modified()
                    .ok()
                    .and_then(|at| at.duration_since(UNIX_EPOCH).ok())
                    .and_then(|since| u64::try_from(since.as_nanos()).ok()),
            }),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(LedgerMark::default()),
            Err(error) => Err(io(&path)(error)),
        }
    }

    /// A number for the last bytes of the ledger's first `length`, for a change that kept its
    /// size and time. Only the same build of Harness gives the same number.
    pub fn ledger_end(&self, id: &str, length: u64) -> Result<u64, LedgerError> {
        let path = self.thread_dir(id)?.join(LEDGER);
        let mut end = Vec::with_capacity(CHECKED);
        let mut file = File::open(&path).map_err(io(&path))?;
        let checked = length.min(CHECKED as u64);
        file.seek(SeekFrom::Start(length - checked))
            .map_err(io(&path))?;
        file.take(checked)
            .read_to_end(&mut end)
            .map_err(io(&path))?;
        let mut hasher = DefaultHasher::new();
        end.hash(&mut hasher);
        Ok(hasher.finish())
    }
}
