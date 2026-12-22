//! Replaces small files whole, so a crash or a second writer never leaves half of one.

use std::io::Write;
use std::path::Path;

/// Writes beside `path` under a name of its own, then takes its place. `durable` waits for the
/// disk first, for files that nothing else could rebuild.
pub fn replace(path: &Path, bytes: &[u8], durable: bool) -> std::io::Result<()> {
    let folder = path.parent().unwrap_or(Path::new("."));
    let mut temporary = tempfile::NamedTempFile::new_in(folder)?;
    temporary.write_all(bytes)?;
    if durable {
        temporary.as_file().sync_all()?;
    }
    temporary
        .persist(path)
        .map(|_| ())
        .map_err(|error| error.error)
}
