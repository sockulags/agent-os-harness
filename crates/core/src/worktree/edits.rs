//! Small local changes can wait for admission without materializing a checkout.
//! No temporary Git index, stash, or objects in the source repository.
use super::{Path, PathBuf, command, git_with_input};
use std::{
    fs::{self, File, Permissions},
    io::{Read, Write},
    path::Component,
    sync::atomic::{AtomicUsize, Ordering},
};

const MAX_INPUT: usize = 512 * 1024;
const MAX_NAMES: usize = 128;
const PROCESS_LIMIT: usize = 16 * 1024 * 1024;
static RESERVED: AtomicUsize = AtomicUsize::new(0);

struct NewFile {
    path: PathBuf,
    bytes: Vec<u8>,
    mode: Permissions,
}

pub(super) struct Edits {
    patch: Vec<u8>,
    files: Vec<NewFile>,
    reserved: usize,
}

impl Drop for Edits {
    fn drop(&mut self) {
        RESERVED.fetch_sub(self.reserved, Ordering::Relaxed);
    }
}

impl Edits {
    pub fn capture(project: &Path, commit: &str, names: &[PathBuf], tracked: bool) -> Option<Self> {
        if names.len() > MAX_NAMES || !project.join(".git").exists() {
            return None;
        }
        // The reservation covers capture as well as queueing. Empty inputs use
        // the clean fast path and never touch the shared budget.
        RESERVED
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |used| {
                (used <= PROCESS_LIMIT - MAX_INPUT).then_some(used + MAX_INPUT)
            })
            .ok()?;
        let mut input = Self {
            patch: vec![],
            files: vec![],
            reserved: MAX_INPUT,
        };
        let mut remaining = MAX_INPUT;
        if tracked {
            input.patch = command::limited(
                project,
                &[
                    "--no-optional-locks",
                    "diff",
                    "--binary",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--no-color",
                    "--no-relative",
                    "--src-prefix=a/",
                    "--dst-prefix=b/",
                    commit,
                    "--",
                ],
                remaining,
            )?;
            input.patch.shrink_to_fit();
            remaining -= input.patch.len();
        }
        for name in names {
            let path = destination(project, name, false).ok()?;
            let meta = fs::symlink_metadata(&path).ok()?;
            remaining =
                remaining.checked_sub(name.as_os_str().len() + std::mem::size_of::<NewFile>())?;
            if !meta.is_file() || meta.len() > remaining as u64 {
                return None;
            }
            let mut file = File::open(&path).ok()?;
            let mut bytes = Vec::with_capacity(meta.len() as usize);
            (&mut file)
                .take(remaining as u64 + 1)
                .read_to_end(&mut bytes)
                .ok()?;
            if bytes.len() as u64 != meta.len() {
                return None;
            }
            remaining -= bytes.len();
            input.files.push(NewFile {
                path: name.clone(),
                bytes,
                mode: meta.permissions(),
            });
        }
        RESERVED.fetch_sub(remaining, Ordering::Relaxed);
        input.reserved -= remaining;
        Some(input)
    }

    pub fn apply(self, root: &Path) -> Result<(), String> {
        if !self.patch.is_empty() {
            git_with_input(root, &["apply", "--binary", "-"], Some(&self.patch))?;
        }
        for item in &self.files {
            let path = destination(root, &item.path, true)?;
            File::create_new(&path)
                .and_then(|mut f| {
                    f.write_all(&item.bytes)?;
                    f.set_permissions(item.mode.clone())
                })
                .map_err(|e| format!("could not restore {}: {e}", item.path.display()))?;
        }
        Ok(())
    }
}

// Do not follow a link or overwrite a file a checkout hook placed at the target.
fn destination(root: &Path, relative: &Path, create: bool) -> Result<PathBuf, String> {
    let mut path = root.to_owned();
    let mut parts = relative.components().peekable();
    if parts.peek().is_none() {
        return Err("missing input name".into());
    }
    while let Some(part) = parts.next() {
        let Component::Normal(name) = part else {
            return Err("invalid input path".into());
        };
        if name.eq_ignore_ascii_case(".git") {
            return Err("reserved input path".into());
        }
        path.push(name);
        if parts.peek().is_some() {
            if create && !path.try_exists().map_err(|e| e.to_string())? {
                fs::create_dir(&path).map_err(|e| e.to_string())?;
            }
            let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
            if !meta.is_dir() {
                return Err("expected a normal input directory".into());
            }
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes() & 0x400 != 0 {
                    return Err("unexpected reparse point".into());
                }
            }
        }
    }
    Ok(path)
}
