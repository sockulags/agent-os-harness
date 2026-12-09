//! Spec 5 rev 7: stopping an agent stops everything it started.
//!
//! Adapters start through wrappers (`npx` is `npx.cmd` on Windows, which starts Node, which
//! starts the adapter, which may start the provider's own server). Killing only the first
//! process leaves the rest running: they keep using CPU, and Codex keeps the lock on the
//! session's rollout file, so a later `session/load` fails as "in use by another Codex client".

use std::process::{Command as StdCommand, Stdio};

use tokio::process::Command;

/// Windows' `CREATE_NO_WINDOW`: a console program started from the app gets no window of its own.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Starts a console program without a window: Harness is a windowed app, and on Windows every
/// console child (`npx.cmd`, `cmd`, `git`, `taskkill`) would otherwise open one and leave it.
pub fn no_window(command: &mut StdCommand) -> &mut StdCommand {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// [`no_window`] for a Tokio command.
pub fn no_window_async(command: &mut Command) -> &mut Command {
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    command
}

/// Puts the agent in a process group of its own, so the whole group can be stopped (Unix).
/// On Windows `taskkill /T` follows the parent links instead.
pub(crate) fn own_group(command: &mut Command) {
    #[cfg(unix)]
    command.process_group(0);
    #[cfg(not(unix))]
    let _ = command;
}

/// Stops the process with this id and every process it started, without waiting.
pub(crate) fn kill(pid: u32) {
    #[cfg(windows)]
    let mut command = {
        let mut command = StdCommand::new("taskkill");
        command.args(["/PID", &pid.to_string(), "/T", "/F"]);
        command
    };
    #[cfg(not(windows))]
    let mut command = {
        let mut command = StdCommand::new("kill");
        command.args(["-KILL", "--", &format!("-{pid}")]);
        command
    };
    let _ = no_window(&mut command)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}
