---
intent: 2026-12-harness
rev: 1
built_on: spec@1
status: draft
source: files
---

# Plan: phase 0, probe and skeleton

Execution: units are delivered one at a time in the order below. Every unit leaves the repository
checks green on Windows and Linux. U6 needs Lucas at his Windows machine and runs when he has
time to test; it does not block phase 1.

## Units

- [U1] Rust workspace and repository checks
- [U2] ACP client and process supervisor — depends on U1
- [U3] `harness probe` and the capability matrix — depends on U2
- [U4] Tauri shell with version, matrix and default theme — depends on U1
- [U5] Signed auto update and the release flow — depends on U4
- [U6] Phase 0 check on Lucas's machine, deferred — depends on U3, U5

### U1 Rust workspace and repository checks

Outcome: a Cargo workspace with `crates/contracts`, `crates/core`, `crates/acp` and `crates/cli`
(binary `harness` that prints its version), and CI running the repository checks on Windows and
Linux.
Boundaries: no ACP code, no UI.
Acceptance: `harness --version` prints the workspace version; CI is green on both platforms.
Ground truth: `cargo test`, CI run on the pull request.
Dependencies: none.

### U2 ACP client and process supervisor

Outcome: `crates/acp` starts an ACP agent from a provider definition, runs initialize, new session,
prompt, cancel and load session, answers permission requests through a gate callback, stops idle
agents and samples CPU and memory.
Boundaries: no provider-specific code beyond the command line to start each adapter. No UI.
Acceptance: spec 5 and 6; a refused permission request reaches the agent as refused.
Ground truth: `cargo test -p acp` against a scripted fake ACP agent.
Dependencies: U1.

### U3 `harness probe` and the capability matrix

Outcome: `harness probe [claude|codex|gemini|all]` runs the eight checks and writes
`docs/acp-capabilities.md`.
Boundaries: checks only; no gate rules beyond refusing the probe's own test write.
Acceptance: spec 1 to 4.
Ground truth: `cargo test -p cli` against the fake agent, including a provider that is missing and
one that writes without asking.
Dependencies: U2.

### U4 Tauri shell with version, matrix and default theme

Outcome: a Tauri app in `apps/desktop` that shows its version and the latest probe matrix, styled
only through tokens in Basis's `design-system.json` format with Basis's default values, light and
dark.
Boundaries: no threads, no chat.
Acceptance: spec 7; changing a token value changes the look without a code change.
Ground truth: UI test of the matrix page; screenshot in the pull request.
Dependencies: U1.

### U5 Signed auto update and the release flow

Outcome: Tauri updater with a signing key built into the app, `harness release prepare` and
`verify`, a release workflow on tags and a rehearsal job on release pull requests.
Boundaries: Windows installer only.
Acceptance: spec 8 to 12.
Ground truth: CI rehearsal job green; a refused tampered update in a test.
Dependencies: U4.

### U6 Phase 0 check on Lucas's machine, deferred

Outcome: the probe matrix from real Claude Code, Codex and Agy on Windows is committed, and 0.1 to
0.2 by auto update is observed.
Boundaries: no code changes except fixes the gate finds, each as its own pull request.
Acceptance: the ground truth of phase 0 in the spec.
Ground truth: `docs/phase-gates.md` entry with date, versions and results.
Dependencies: U3, U5.
