# Verify Harness

For a real desktop thread, use **Windows desktop and Rust ledger** below. For an authenticated provider response, use **Live provider login**. The browser check covers preview interactions and video.

## Launch

Use PowerShell at the root of the checkout under test. Use Node 24, pnpm and the Windows npm installation of agent-video under `%APPDATA%\npm`. The helper uses its Playwright package. Check for Chromium and ffmpeg. Voice is off.

```powershell
agent-video doctor
pnpm --dir apps/desktop install --frozen-lockfile --ignore-scripts
node .agent-os/verify/check.mjs
```

The last command starts Vite, checks the preview, takes two screenshots and stops Vite. It writes to `target/evidence`. For a run, pass the full evidence directory as the first argument instead. Use a fresh directory for each run.

The recorder runs this command from the checkout. Leave the port free for it.

```powershell
pnpm --dir apps/desktop dev --host 127.0.0.1 --port 15173 --strictPort
```

The browser loads the desktop UI with sample data from `apps/desktop/src/preview.ts`. It needs no credentials or environment secrets. Another copy can run on a different port. Keep the port in the command and both URLs in the template in sync.

## Doctor

Wait for the helper to print `Ready` with its PID, checkout and thread URL. It waits for its own Vite process to announce the strict port. It opens a fresh browser and checks that the postcode reply offers **Bookmark message**, the native bridge is absent and the thread has no stored bookmark. Stop on any mismatch.

## Drive

Open `http://127.0.0.1:15173/?thread=t20261208091500-a1b2c3d4&theme=light`. Hover over the reply that explains why the postcode disappears. Click **Bookmark message** below the reply. Reload the page. Check that the same reply shows a filled bookmark with **Remove bookmark** and `aria-pressed="true"`. Leave the sample approval card alone.

## Evidence

Open `bookmark-action.png` and `bookmark-restored.png`. The helper crops the reply from a 1280 by 900 viewport. Check the outline and filled icon beside the timestamp. Require the same nonempty value in `localStorage` under `harness.thread.t20261208091500-a1b2c3d4.bookmarks` immediately after the click and after reload. The helper prints the key, value and `restored` on success. Use the PNG files for visual comparisons.

## Record

The helper copies `video.yaml` to `video/run.yaml` with absolute checkout and login paths. Edit the copy for the claim under test. Give each caption a matching check. Record only the changed checkout. The template hides only the Vite client script. It leaves errors visible.

Enter the evidence directory. The first line below uses the standalone directory. Skip that line if already in the run's evidence directory. Run each command only after the previous one succeeds.

```powershell
Set-Location target/evidence
agent-video validate video/run.yaml
agent-video explore video/run.yaml
agent-video render video/run.yaml --preview --json -o video/preview.mp4
agent-video clean video/preview.mp4 --outputs
agent-video render video/run.yaml --json -o video/run.mp4
agent-video inspect video/run.mp4
```

Open the overview and every step frame. Check each caption against the visible icon. Reject clipped controls, errors or unexpected data. Check `video/run.json` for three passing checks in this example, `server.started` set to true and `server.cwd` equal to the checkout. Keep the report, MP4 and VTT together. For a run, set the video entry in `evidence.json` to `{"file":"video/run.mp4","captions":"video/run.vtt","lang":"en"}` for English captions.

## Cleanup

The helper checks its live child handle and PID before stopping that child in a finally block. The recorder starts and stops its own server for each pass. It refuses an occupied port. Never stop the listener by port. Keep the captures in the ignored evidence directory. After reviewing and copying the frames, clear the recorder's temporary files.

```powershell
agent-video clean video/run.mp4
```

## Helpers

`node .agent-os/verify/check.mjs` runs the browser check and prepares the recording. Both this command and `agent-video render video/run.yaml --json -o video/run.mp4` call `login.mjs`. It accepts only the anonymous user `preview` from `setup.with`.

## Windows desktop and Rust ledger

Use this check for desktop startup, WebView2, thread creation and recovery. CI runs the UI and Rust suites. The updater rehearsal runs a windowless version check. Neither drives this window. Run these commands from the checkout root after installing the UI dependencies above. Use the default Cargo target directory. Stop if a build fails.

```powershell
pnpm --dir apps/desktop build
cargo build --locked -p harness-desktop --features tauri/custom-protocol
cargo build --locked -p harness-cli --bins
node .agent-os/verify/native.mjs
```

The desktop build embeds the UI. Rebuild after a change. The helper uses WebView2 and the same Playwright installation as the browser check. Set `AGENT_OS_BETA` to the local beta folder containing `skills/work/SKILL.md` if the Codex plugin cache lacks version 0.0.1.

The helper prints a fresh directory under `target/evidence`. It sets `HARNESS_HOME` only for its children and disables updates there. It overrides all three providers with the repository's scripted ACP agent. The probe must report two ready agents and one signed out agent. Check that the signed out Gemini option is disabled. The labels in these screenshots describe fixtures.

The helper starts the checkout's executable twice. Each launch has its own WebView2 profile and a temporary debugging port. It reads the endpoint from that profile and requires the Tauri origin and bridge. Leave any installed app running. The helper stops only its own child by process handle and PID.

1. In `start.png`, check the unique message under **No project**. The helper clicks **Start thread**.
2. Check the echoed message in `reply.png`. Read `home/threads/<id>/meta.json` and `ledger.jsonl` in the printed directory. The thread ID must match its folder. Sequence numbers must start at one with no gaps. The user message must precede the matching reply. Require a completed turn and no error event.
3. In the new window the helper clicks the thread in the sidebar. Check the same reply in `restored.png`. Require `PASS Tauri ledger replay`. The original ledger bytes must still be present in order at the start of the file.

Use these focused tests for ledger recovery and provider status handling.

```powershell
cargo test --locked -p harness-core ledger::tests
cargo test --locked -p harness-cli --test probe
```

## Live provider login

Run this separately when verifying access to real providers. Name only the providers in scope. This example checks all three. The full Harness probe sends real test prompts and uses account quota. It may download pinned adapters and exercises tools in scratch folders. Keep it out of routine CI.

```powershell
node .agent-os/verify/accounts.mjs codex claude gemini
```

The helper checks the active Codex and Claude CLI sessions without printing account details. Gemini uses the Antigravity `agy` adapter. Each provider runs through the checkout's built-in ACP definition with a fresh Harness home for the run. The user's provider overrides and model settings do not apply. The helper writes no login credentials. Keep all probe files private. Even with `--out`, Harness also updates the latest matrix in its own home.

Read `login.json` in the printed directory. Require a confirmed CLI login where checked, ACP status `ready` and a passing `prompt` check for the PONG reply. A missing adapter leaves login unknown. If a later check fails, inspect the provider's JSON before attributing the failure to login. A passing login check alone says nothing about write access, cancellation or billing.

## Not covered yet

The video shows the browser preview. Use the native screenshots and ledger for desktop claims. The scripted thread and live account probe are separate checks. To verify a specific installed configuration, sign-in flow or real conversation in the desktop app, drive that path separately. Follow the unit and repository checks in `AGENTS.md` before claiming a delivery unit complete.
