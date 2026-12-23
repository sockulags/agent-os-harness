# Harness

Harness is a Windows desktop app for running coding agents with your own provider accounts.
Start a chat with Claude, Codex or Gemini. Use `/present` for inline diagrams
and open Settings → Skills for optional instructions shared across providers.
No Agent OS installation is required.

![A thread in Harness](docs/screenshots/readme.png)

## Install

Download `Harness_<version>_x64-setup.exe` from the
[latest release](https://github.com/sockulags/agent-os-harness/releases/latest) and run it.
Installed apps update themselves and check the signature of each update.

You need

- 64-bit Windows with the WebView2 runtime, which the installer adds if it is missing
- Git on PATH for projects
- Node.js with npm on PATH for the Claude and Codex adapters
- An account with at least one of Claude, Codex or Gemini. Gemini also needs
  [Antigravity CLI](docs/thread.md#setting-up-gemini)

Threads, settings and logs stay in `~/.harness` on your computer. Your provider receives what you
send in a thread.

See the [desktop guide](docs/thread.md), [Harness on your phone](docs/phone.md) and [release instructions](docs/releasing.md).

## Build from source

Use Node 24, pnpm 10 and the Rust version in `rust-toolchain.toml`, which rustup installs by itself.

    pnpm --dir apps/desktop install --frozen-lockfile
    pnpm --dir apps/desktop tauri dev

`pnpm --dir apps/desktop dev` shows the interface in a browser with sample data. CI runs the
checks in [ci.yml](.github/workflows/ci.yml).

## Verification

On Windows use Node 24 and install agent-video under %APPDATA%\npm with Playwright
and Chromium available. From the repository root run

    pnpm --dir apps/desktop install --frozen-lockfile --ignore-scripts

    node .agent-os/verify/check.mjs

This checks a browser preview. For desktop recovery run

    pnpm --dir apps/desktop build
    cargo build --locked -p harness-desktop --features tauri/custom-protocol
    cargo build --locked -p harness-cli --bins
    node .agent-os/verify/native.mjs
    node .agent-os/verify/phone.mjs

Inspect the restarted window and ledger.
The separate accounts helper sends real prompts and consumes provider quota. Keep its
output private.

## Field checks without tracked sign-off

See [field checks for daily work](docs/phase-gates.md) for the latest local results and remaining Windows runs.

| Unit | Evidence still needed |
| --- | --- |
| U6 | Real Claude Code, Codex and Agy on Windows and an installed signed update from 0.1 to 0.2 |
| U12 | An investigation in e-forms with Claude and Codex each leading |
| U19 | An e-forms feature through pull request with different providers building and reviewing |
| U27 | A week of ordinary use without editing settings files by hand |

The numbered requirements and unit contracts are in
[intents/2026-12-harness](intents/2026-12-harness): intent, spec and plan.
The two historical U64 titles share one entry in [the unit registry](intents/2026-12-harness/units.json).
