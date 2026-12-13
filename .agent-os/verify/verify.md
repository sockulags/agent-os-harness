# Verify Harness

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

## Not covered yet

The preview proves browser behavior with sample data. Use the native Tauri app for window behavior and the Rust ledger. Use the CLI probe for provider access. Verify real stored results separately for those paths. Follow the unit checks and repository checks in `AGENTS.md` before claiming a delivery unit complete.
