---
intent: 2026-12-harness
rev: 2
built_on: spec@2
status: draft
source: files
---

# Plan: phase 0, probe and skeleton; phase 1, one thread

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

Phase 1 (spec rev 2), in this order:

- [U7] Thread ledger — depends on U1
- [U8] Harness MCP server and the probe's ninth check — depends on U2, U3
- [U9] Gate rules from the beta — depends on U7, U8
- [U10] Main agent session — depends on U8, U9
- [U11] Thread view — depends on U4, U10
- [U12] Phase 1 check on Lucas's machine, deferred — depends on U11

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

### U7 Thread ledger

Outcome: `crates/core` writes and replays an append-only ledger per thread under
`~/.harness/threads/<id>/`, with a thread list. Every event type is in `crates/contracts` and
reaches the UI as a generated type.
Boundaries: no SQLite yet; the ledger is the only store. No UI.
Acceptance: spec 25 and the replay half of 26.
Ground truth: `cargo test -p harness-core` writes a thread, restarts the store and replays the same
events in order; a torn last line is ignored, not fatal.
Dependencies: U1.

### U8 Harness MCP server and the probe's ninth check

Outcome: an MCP server over streamable HTTP on `127.0.0.1` inside the Harness process, one token
per session, passed to agents in `session/new`. Tools `read_playbook`, `begin_stage`, `end_run`,
`gate_status`, `ask_user` exist with their schemas; their effects come in U9 and U10. `harness
probe` checks that an agent can call a tool.
Boundaries: no gate rules. No UI.
Acceptance: spec 16 to 18.
Ground truth: `cargo test` with the fake agent calling the server with and without the token;
`read_playbook` refuses `../`; the probe's ninth check passes for the fake agent and fails for a
fake agent that ignores MCP servers.
Dependencies: U2, U3.

### U9 Gate rules from the beta

Outcome: the run state machine (open, begun, stages, ended, paused) and the rules of spec 19 to 24
in `crates/core`, fed by ACP permission requests, client file writes, tool calls, MCP calls and the
git working tree, with the beta's refusal wording. Evidence report "current" means
`.agent-os/evidence/<run>/summary.md` was written after the run's last file change.
Boundaries: the rules for workers and reviewers wait for phase 2. No UI.
Acceptance: spec 19 to 24.
Ground truth: `cargo test -p harness-core` with one test per rule, driven by the fake agent in a
scratch git repository.
Dependencies: U7, U8.

### U10 Main agent session

Outcome: starting a thread with a chosen provider, with or without a project folder, in the
provider's write-turn mode from the probe; the first prompt built from the preamble, the beta's
`work` skill and Lucas's message; prompt, cancel, idle stop and resume through `session/load`.
Boundaries: one thread at a time. No UI beyond commands for U11.
Acceptance: spec 13 to 15, 26 and 28.
Ground truth: `cargo test` runs a scripted investigation with the fake agent as main agent: it
writes a task list, calls `begin_stage`, reads a playbook, answers, calls `end_run`; then Harness
restarts and the thread resumes.
Dependencies: U8, U9.

### U11 Thread view

Outcome: the app's thread list, new-thread picker (main agent from ready providers, optional
folder), conversation with folded tool calls, journey and stage, gate refusals, cards for
`ask_user` and the never-list, send and stop. Styled only through tokens.
Boundaries: one thread open at a time.
Acceptance: spec 13, 14 and 27.
Ground truth: UI tests against recorded ledgers; screenshots, light and dark, in the pull request.
Dependencies: U4, U10.

### U12 Phase 1 check on Lucas's machine, deferred

Outcome: the beta's `investigation` run end to end in e-forms with Claude and with Codex as main
agent, recorded in `docs/phase-gates.md` with date and versions.
Boundaries: no code change unless the check finds a defect, which then gets its own unit.
Acceptance: spec's phase 1 ground truth.
Ground truth: the recorded runs.
Dependencies: U11. Runs when Lucas has time; does not block phase 2 planning.
