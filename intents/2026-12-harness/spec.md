---
intent: 2026-12-harness
rev: 1
built_on: intent@1
status: draft
---

# Run agent-os work from one desktop app, with any of my agents as the main agent

## Summary

Harness is a Tauri app with a Rust core that owns threads, the ledger, the gate and settings. Agents
are processes it starts and stops over ACP: Claude Code through `claude-agent-acp`, Codex through
`codex-acp`, Gemini through `agy acp`. Agents get agent-os playbooks and Harness tools back over a
Harness MCP server. The gate sits in Harness's ACP client, so the beta's rules hold for every
provider without host-specific hooks.

This rev specifies phase 0 in full. Phases 1 to 4 are outlined at the end and get their own
behavior sections in later revs. The design document holds the reasoning.

## Decisions

| Topic | Decision |
| --- | --- |
| Shell and core | Tauri, Rust core in one process |
| Provider connection | ACP for all three; `codex app-server` only if the probe shows ACP missing something |
| Main agent | Chosen among the same agents that can be workers |
| Autonomy | Set by the playbook (agent-os beta); merge, deploy, data deletion, force-push, messages and tracker writes need Lucas's yes |
| Away from the desk | Beta's `autonomous-run`; no scheduled threads |
| Settings | Files: global under `~/.harness`, one per repo that overrides; the main agent edits them with a log and Undo; it never touches provider connections |
| agent-os | Read as is, from a chosen version (tag, branch or local folder); never changed by Harness |
| Look | Same engine as basis-design: tokens to CSS variables, components that read only tokens; a simple theme first; no dependency on Basis being developed further |
| First version | One thread, one playbook, workers |
| First test repo | e-forms, where the beta ran |
| Updates | Signed auto update from the first release; installs when the window closes, never mid-turn |

## Behavior: phase 0

### Probe

1. Given an installed and signed-in provider, when `harness probe <provider>` runs, then it starts
   the provider's ACP agent, runs the seven checks from The Factory's probe (starts and initializes,
   prompt and streaming, usage reporting, writes in write mode, read-only enforced, cancel, resume
   after restart) and an eighth: a write the gate refuses never reaches the disk.
2. Given a provider that is not installed or not signed in, then that provider's row says which and
   the other providers still run.
3. When the probe finishes, then `docs/acp-capabilities.md` holds a dated matrix with the provider
   and adapter versions, and each check's result and detail.
4. Given a provider in a mode that runs tools without asking, then the eighth check says so, and
   the matrix names the mode Harness must use for that provider.

### Processes

5. An agent process starts when a session first needs it and stops after the idle time in the
   setting `agents.idleStopSeconds`.
6. The probe reports CPU and memory per agent process while it runs.

### App and updates

7. The installed app starts, shows its version and the latest probe matrix, in the default theme,
   light or dark.
8. Given a newer signed release on GitHub, when the app has been open for the time in the setting
   `updates.checkDelaySeconds`, then it downloads the release in the background and installs it
   when the window closes. A download whose signature does not match the key built into the app is
   refused and nothing is installed.
9. A turn in progress is never interrupted by an update.

### Release

10. `harness release prepare <version>` sets the version in every manifest; the validator refuses a
    mismatch.
11. CI on a release pull request builds the installer, installs the previous published release on
    a clean Windows runner, updates it to the candidate and starts it without a window.
12. A tag `v<version>` on a merge commit to `main` builds the signed installer and update manifest
    and creates a non-draft GitHub Release. `harness release verify <version>` checks the release
    is Latest, the signature and the manifest.

## Ground truth: phase 0

- `cargo test` covers 1 to 6 and 10 against a scripted fake ACP agent.
- CI runs 11 and 12 on Windows.
- Deferred until Lucas has time to test (decided 2026-12-07), and not blocking phase 1: on his
  Windows machine, `harness probe` with real Claude Code, Codex and Agy, the matrix committed;
  version 0.1 installed from the GitHub Release; 0.2 arrives by auto update. Recorded in
  `docs/phase-gates.md` with date and versions.

## Later phases (outline)

- Phase 1, one thread: pick the main agent, with or without a project; ledger per thread; gate
  rules from the beta; MCP tools `read_playbook`, `begin_stage`, `end_run`, `gate_status`,
  `ask_user`. Gate: the beta's `investigation` run end to end with Claude and with Codex as main
  agent.
- Phase 2, workers: `delegate`, roles mapped to providers, a git worktree per worker,
  `run_check`, evidence under `.agent-os/evidence/<run>/`, optional Basis MCP tools. Gate: a
  `feature` journey delivered to a pull request in e-forms, reviewed by another provider than the
  builder.
- Phase 3, settings: `change_setting` with log and Undo, agent-os version choice, resource view.
  Gate: a week of Lucas's own threads without opening a settings file by hand. Then 1.0.
- Phase 4, parallel threads: only on Lucas's decision. Assumed limit: free CPU and memory.

## Open

- Whether Basis is developed further as its own project. Until then the Basis tools are optional.
- How many threads and agents may run at once in phase 4.
