use super::*;
#[cfg(windows)]
use std::process::Command;

#[derive(Clone, Copy)]
pub(super) enum Git {
    Normal,
    #[cfg(windows)]
    Direct,
}

impl Git {
    pub(super) fn for_checkout(dir: &Path) -> Self {
        #[cfg(windows)]
        if windows_git().is_some() {
            // Compare effective config including origins. Never store or log the values.
            let args = ["config", "--null", "--show-origin", "--list"];
            if let Some(expected) = Self::Normal.query(dir, &args)
                && Self::Direct.query(dir, &args).as_ref() == Some(&expected)
            {
                return Self::Direct;
            }
        }
        #[cfg(not(windows))]
        let _ = dir;
        Self::Normal
    }

    pub(super) fn query(self, dir: &Path, args: &[&str]) -> Option<Vec<u8>> {
        #[cfg(windows)]
        if let Self::Direct = self {
            let mut command = windows_git()?;
            let output = harness_acp::no_window(&mut command)
                .arg("-C")
                .arg(dir)
                .args(args)
                .output()
                .ok()?;
            return output.status.success().then_some(output.stdout);
        }
        git_bytes(dir, args).ok()
    }
}

// Only bypass the extra cmd/git.exe process for the system Git for Windows.
// Leave bundled clients, custom wrappers and portable installations alone.
#[cfg(windows)]
fn windows_git() -> Option<Command> {
    use std::env;
    let root = PathBuf::from(env::var_os("ProgramFiles")?).join("Git");
    let path = env::var_os("PATH")?;
    let selected = env::split_paths(&path)
        .map(|p| p.join("git.exe"))
        .find(|p| p.is_file())?;
    let binary = root.join("mingw64/bin/git.exe");
    if !standard_launcher(&root, &selected)
        || env::current_exe().ok()?.parent()?.join("git.exe").exists()
        || env::var_os("GIT_EXEC_PATH").is_some()
        || !binary.is_file()
    {
        return None;
    }
    let mut command = Command::new(binary);
    let paths = [root.join("mingw64/bin"), root.join("usr/bin")];
    command.env(
        "PATH",
        env::join_paths(paths.into_iter().chain(env::split_paths(&path))).ok()?,
    );
    command.env("MSYSTEM", "MINGW64");
    if env::var_os("HOME").is_none() {
        command.env("HOME", env::var_os("USERPROFILE")?);
    }
    Some(command)
}

#[cfg(any(windows, test))]
fn standard_launcher(root: &Path, selected: &Path) -> bool {
    root.is_absolute() && selected == root.join("cmd/git.exe")
}

#[test]
fn a_custom_git_keeps_its_own_launcher() {
    let base = std::env::current_dir().unwrap();
    let root = base.join("Git");
    assert!(standard_launcher(&root, &root.join("cmd/git.exe")));
    assert!(!standard_launcher(
        &root,
        &base.join("portable/Git/cmd/git.exe")
    ));
    assert!(!standard_launcher(
        Path::new("Git"),
        Path::new("Git/cmd/git.exe")
    ));
}
