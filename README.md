# Harness

Harness is a Windows desktop app for running coding agents with your own provider accounts.
Start a chat with Claude, Codex or Gemini. Use `/present` for inline diagrams
and open Settings → Skills for optional instructions shared across providers.
No Agent OS installation is required.

See the [desktop guide](docs/thread.md) and [release instructions](docs/releasing.md).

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

[Optional CrabOS management for adapters and checks](docs/crabos.md)
