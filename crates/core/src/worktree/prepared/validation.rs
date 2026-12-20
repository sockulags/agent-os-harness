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

// Only bypass the extra cmd or bin shim for the installed Git for Windows.
// Leave bundled clients, custom wrappers and portable installations alone.
#[cfg(windows)]
pub(in crate::worktree) fn windows_git() -> Option<Command> {
    use std::env;
    let root = PathBuf::from(env::var_os("ProgramFiles")?).join("Git");
    let path = env::var_os("PATH")?;
    let selected = env::split_paths(&path)
        .map(|p| p.join("git.exe"))
        .find(|p| p.is_file())?;
    let (binary, system) = runtime(&root)?;
    if !standard_launcher(&root, &selected)
        || env::current_exe().ok()?.parent()?.join("git.exe").exists()
        || env::var_os("GIT_EXEC_PATH").is_some()
        || env::var_os("HARNESS_GIT_LAUNCHER").is_some()
    {
        return None;
    }
    let mut command = Command::new(&binary);
    let home = if let Some(home) = env::var_os("HOME") {
        PathBuf::from(home)
    } else {
        let home = PathBuf::from(env::var_os("USERPROFILE")?);
        if let (Some(mut drive), Some(folder)) = (env::var_os("HOMEDRIVE"), env::var_os("HOMEPATH"))
        {
            drive.push(folder);
            if Path::new(&drive) != home && Path::new(&drive).is_dir() {
                return None;
            }
        }
        command.env("HOME", &home);
        home
    };
    if !home.is_absolute() {
        return None;
    }
    let paths = [
        binary.parent()?.to_owned(),
        root.join("usr/bin"),
        home.join("bin"),
    ];
    command.env(
        "PATH",
        env::join_paths(paths.into_iter().chain(env::split_paths(&path))).ok()?,
    );
    command.env("MSYSTEM", system);
    Some(command)
}

#[cfg(any(windows, test))]
fn standard_launcher(root: &Path, selected: &Path) -> bool {
    root.is_absolute()
        && ["cmd/git.exe", "bin/git.exe"]
            .iter()
            .any(|name| selected == root.join(name))
}

#[cfg(any(windows, test))]
fn runtime(root: &Path) -> Option<(PathBuf, &'static str)> {
    let mut installed = [("ucrt64", "UCRT64"), ("mingw64", "MINGW64")]
        .into_iter()
        .map(|(dir, system)| (root.join(dir).join("bin/git.exe"), system))
        .filter(|(p, _)| p.is_file());
    let first = installed.next()?;
    // Multiple runtime folders can indicate an interrupted upgrade.
    installed.next().is_none().then_some(first)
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

#[test]
fn selects_a_single_known_windows_runtime_or_falls_back() {
    let folder = tempfile::tempdir().unwrap();
    let root = folder.path();
    assert!(standard_launcher(root, &root.join("bin/git.exe")));
    assert!(!standard_launcher(root, &root.join("custom/git.exe")));
    assert!(runtime(root).is_none());
    for name in ["ucrt64", "mingw64"] {
        let binary = root.join(name).join("bin/git.exe");
        std::fs::create_dir_all(binary.parent().unwrap()).unwrap();
        std::fs::write(&binary, []).unwrap();
        if name == "ucrt64" {
            assert_eq!(runtime(root), Some((binary, "UCRT64")));
        }
    }
    assert!(runtime(root).is_none());
    std::fs::remove_file(root.join("ucrt64/bin/git.exe")).unwrap();
    assert_eq!(runtime(root).unwrap().1, "MINGW64");
}
