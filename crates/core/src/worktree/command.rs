use std::path::Path;
use std::process::{Command, Stdio};

/// These jobs redirect every stream. On Windows creating an extra hidden
/// console for every Git query is expensive. Reuse an attached console when
/// possible. A GUI process without a console still needs CREATE_NO_WINDOW.
pub(crate) fn git_command() -> Command {
    let mut command = Command::new("git");
    if cfg!(windows) && std::fs::File::open(r"\\.\CONIN$").is_err() {
        harness_acp::no_window(&mut command);
    }
    command
}

pub(crate) fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    git_with_input(dir, args, None)
}

pub(crate) fn git_with_input(
    dir: &Path,
    args: &[&str],
    input: Option<&[u8]>,
) -> Result<String, String> {
    execute(git_command(), dir, args, input)
}

// Keep all other Git commands on the normal launcher. Checkout and its
// metadata probes are latency sensitive when several worktrees start together.
fn checkout_command() -> Command {
    #[cfg(windows)]
    if let Some(mut cmd) = super::prepared::validation::windows_git() {
        if std::fs::File::open(r"\\.\CONIN$").is_err() {
            harness_acp::no_window(&mut cmd);
        }
        return cmd;
    }
    git_command()
}

pub(super) fn checkout_git(dir: &Path, args: &[&str]) -> Result<String, String> {
    execute(checkout_command(), dir, args, None)
}

pub(super) fn add_worktree(
    dir: &Path,
    ceiling: Option<std::ffi::OsString>,
    args: &[&str],
) -> Result<String, String> {
    let mut cmd = checkout_command();
    // If the repository is removed or malformed, never fall through to a
    // parent checkout. Keep the selected Git launcher and all hook settings.
    if let Some(ceiling) = ceiling {
        cmd.env("GIT_CEILING_DIRECTORIES", ceiling);
    }
    execute(cmd, dir, args, None)
}

pub(super) fn checkout_bytes(dir: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    bytes(checkout_command(), dir, args)
}

fn execute(
    mut cmd: Command,
    dir: &Path,
    args: &[&str],
    input: Option<&[u8]>,
) -> Result<String, String> {
    let mut child = cmd
        .arg("-C")
        .arg(dir)
        .args(args)
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("could not run git: {error}"))?;
    if let (Some(input), Some(mut stdin)) = (input, child.stdin.take()) {
        use std::io::Write;
        stdin
            .write_all(input)
            .map_err(|error| format!("could not feed git: {error}"))?;
    }
    let output = child
        .wait_with_output()
        .map_err(|error| format!("git did not finish: {error}"))?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    } else {
        Err(format!(
            "git {} failed: {}",
            args.join(" "),
            String::from_utf8_lossy(&output.stderr).trim()
        ))
    }
}

/// What Git printed for `input`, and whether it got to the end. The input is written while the
/// answers are read: with many lines both pipes fill up, and one after the other would hang.
pub(super) fn answers(dir: &Path, args: &[&str], input: &[u8]) -> Result<(Vec<u8>, bool), String> {
    let mut child = git_command()
        .arg("-C")
        .arg(dir)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("could not run git: {error}"))?;
    let stdin = child.stdin.take();
    let output = std::thread::scope(|scope| {
        if let Some(mut stdin) = stdin {
            use std::io::Write;
            // Git closes its end when it stops early. The missing answers say so.
            scope.spawn(move || stdin.write_all(input));
        }
        child.wait_with_output()
    })
    .map_err(|error| format!("git did not finish: {error}"))?;
    Ok((output.stdout, output.status.success()))
}

pub(crate) fn git_bytes(dir: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    bytes(git_command(), dir, args)
}

fn bytes(mut cmd: Command, dir: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let output = cmd
        .arg("-C")
        .arg(dir)
        .args(args)
        .output()
        .map_err(|error| format!("could not run git: {error}"))?;
    if output.status.success() {
        Ok(output.stdout)
    } else {
        Err(format!(
            "git {} failed: {}",
            args.join(" "),
            String::from_utf8_lossy(&output.stderr).trim()
        ))
    }
}

/// Bound optional queue probes before buffering their output. A failed probe
/// leaves the normal synchronous checkout responsible for diagnostics.
pub(super) fn limited(dir: &Path, args: &[&str], limit: usize) -> Option<Vec<u8>> {
    use std::io::Read;
    let mut child = checkout_command()
        .arg("-C")
        .arg(dir)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut out = Vec::new();
    let read = child
        .stdout
        .take()
        .unwrap()
        .take(limit as u64 + 1)
        .read_to_end(&mut out);
    if read.is_err() || out.len() > limit {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    }
    child.wait().ok()?.success().then_some(out)
}
