---
intent: 2026-12-harness
rev: 7
built_on: spec@7
status: draft
source: files
---

# Plan: phase 0, probe and skeleton; phase 1, one thread; phase 2, workers; phase 3, settings

Execution: units are delivered one at a time in the order below. Every unit leaves the repository
checks green on Windows and Linux. U6 needs the user at their Windows machine and runs when they have
time to test; it does not block phase 1.

## Units

- [U1] Rust workspace and repository checks
- [U2] ACP client and process supervisor — depends on U1
- [U3] `harness probe` and the capability matrix — depends on U2
- [U4] Tauri shell with version, matrix and default theme — depends on U1
- [U5] Signed auto update and the release flow — depends on U4
- [U6] Phase 0 check on the user's machine, deferred — depends on U3, U5

Phase 1 (spec rev 2), in this order:

- [U7] Thread ledger — depends on U1
- [U8] Harness MCP server and the probe's ninth check — depends on U2, U3
- [U9] Gate rules from the beta — depends on U7, U8
- [U10] Main agent session — depends on U8, U9
- [U11] Thread view — depends on U4, U10
- [U12] Phase 1 check on the user's machine, deferred — depends on U11

Phase 2 (spec rev 3), in this order. U3 also gained a "Run probe" button in the app (PR 27), so
an installed app can pick a main agent without a developer checkout.

- [U13] Repository settings and roles — depends on U10
- [U14] Worker sessions and the worker gate — depends on U13
- [U15] Builder worktrees and `accept_worker` — depends on U14
- [U16] `run_check`, the code-run rule and `harness.json` — depends on U14
- [U17] Workers in the thread view — depends on U11, U14
- [U18] Extra MCP servers — depends on U14
- [U20] Compact thread, model and trust at thread start — depends on U17
- [U21] Thought level at thread start — depends on U20
- [U19] Phase 2 check on the user's machine — depends on U15, U16, U17, U20, U21

Phase 3 (spec rev 5), in this order. The user asked to go on to phase 3 while U19 waits for their
time; a defect U19 finds gets its own unit.

- [U22] Settings changes with log and Undo — depends on U13
- [U23] `change_setting` for the main agent, live reload — depends on U22
- [U24] Settings page — depends on U22
- [U25] agent-os version choice — depends on U22
- [U26] Resources page — depends on U17
- [U27] Phase 3 check on the user's machine — depends on U23, U24, U25, U26, U28, U29, U30, U31, U32

Before U27 (spec rev 6), from a review of 0.3.0's code and a recorded demo on 2026-12-08:

- [U28] Gate patterns that match commands, and agent-locked keys — depends on U23
- [U29] Pinned adapter versions — depends on U3
- [U30] Folder picker at thread start — depends on U11
- [U31] Compact activity lines that name Harness tools — depends on U20

Before U27 (spec rev 7), from the user's first run of 0.3.1 on 2026-12-09:

- [U32] Stop an agent's whole process tree, without console windows — depends on U2, U3
- [U33] The whole app on the shadcn preset — depends on U4, U31
- [U34] Glass window and the status sidebar — depends on U33
- [U35] Glass pages and the new-thread start page — depends on U34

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

### U6 Phase 0 check on the user's machine, deferred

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
`work` skill and the user's message; prompt, cancel, idle stop and resume through `session/load`.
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

### U12 Phase 1 check on the user's machine, deferred

Outcome: the beta's `investigation` run end to end in a real project with Claude and with Codex as main
agent, recorded in `docs/phase-gates.md` with date and versions.
Boundaries: no code change unless the check finds a defect, which then gets its own unit.
Acceptance: spec's phase 1 ground truth.
Ground truth: the recorded runs.
Dependencies: U11. Runs when the user has time; does not block phase 2 planning.

### U13 Repository settings and roles

Outcome: `.harness/settings.json` in a thread's project overrides the global settings key by key;
the `roles`, `workers` and `checks` sections in `crates/contracts` with defaults; a resolver that
gives the provider and model for a role in a thread.
Boundaries: no worker starts yet.
Acceptance: spec 29 and the settings parts of 31 to 33.
Ground truth: `cargo test` on the merge and the resolver, including a role with no entry falling
back to the main agent's provider.
Dependencies: U10.

### U14 Worker sessions and the worker gate

Outcome: `delegate`, `wait_workers` and `stop_worker`; worker sessions with the beta's
`worker.md` and role file first; the parallel limit and queue; model choice over ACP where
offered; worker events in the ledger tagged by worker; the worker gate of spec 37 to 39 and the
reviewer rule of 31.
Boundaries: builders cannot start yet (U15). No UI.
Acceptance: spec 30 to 34 and 37 to 39, 41.
Ground truth: `cargo test` with the fake agent as main agent delegating to a fake reader and a
fake reviewer; a worker's push and file write refused; a reviewer on the builder's provider
refused; `wait_workers` returning "running" after its wait.
Dependencies: U13.

### U15 Builder worktrees and `accept_worker`

Outcome: a builder's worktree from the project's commit plus uncommitted changes, the builder
confined to it, `accept_worker` applying its changes with the conflict refusal, removal at run
end unless kept.
Boundaries: Git through the `git` command, as the gate already uses it.
Acceptance: spec 35, 36 and the `accept_worker` part of 32.
Ground truth: `cargo test` in a scratch repository: a fake builder edits in its worktree, a write
outside it is refused, `accept_worker` brings the change over, a conflicting change is refused.
Dependencies: U14.

### U16 `run_check`, the code-run rule and `harness.json`

Outcome: `run_check` with output saved under the evidence folder; the code-run rule of spec 40 in
the run-end follow-up; `harness.json` written when a run ends.
Boundaries: checks come only from settings.
Acceptance: spec 32 (`run_check`), 40, 42.
Ground truth: `cargo test`: a passing and a failing check with their logs; a code run without a
reviewer gets the follow-up; `harness.json` matches the workers and checks of the run.
Dependencies: U14.

### U17 Workers in the thread view

Outcome: worker rows in the thread view with role, provider, state and files changed, each
opening its transcript, and a stop button. Styled only through tokens.
Boundaries: the view is still built from the ledger alone.
Acceptance: spec 43.
Ground truth: UI tests against a recorded ledger with a builder and a reviewer; screenshots,
light and dark, in the pull request.
Dependencies: U11, U14.

### U18 Extra MCP servers

Outcome: the `mcpServers` setting passed in `session/new` to the main agent and to the roles each
entry names.
Boundaries: no Basis-specific code.
Acceptance: spec 44.
Ground truth: `cargo test`: the fake agent sees the extra server in `session/new` for the roles
named and not for others.
Dependencies: U14.

### U20 Compact thread, model and trust at thread start

Outcome: the activity folding and the single task list of spec 45; model and trust pickers on
the new-thread page, kept in the thread's meta and applied by the session (spec 46, 47). The
probe records the models each provider offers.
Boundaries: the folding and the counts are done by the core's view, not by the UI. Role models
stay in settings until phase 3.
Acceptance: spec 45 to 47.
Ground truth: `cargo test` for the view's folding, the model set on start and on load, and the
three trust levels; UI tests for the activity line and the pickers; screenshots light and dark.
Dependencies: U17.

### U21 Thought level at thread start

Outcome: the thought level of spec 46 beside the model: recorded by the probe, picked on the
new-thread page, kept in the thread's meta and set after the model on `session/new` and
`session/load`.
Boundaries: values come only from the provider's `thought_level` config option.
Acceptance: spec 46.
Ground truth: `cargo test` with the fake agent's effort option; UI test for the picker.
Dependencies: U20.

### U19 Phase 2 check on the user's machine

Outcome: a `feature` journey in a real project delivered to a pull request with builder and reviewer on
different providers, recorded in `docs/phase-gates.md` with date and versions.
Boundaries: no code change unless the check finds a defect, which then gets its own unit.
Acceptance: spec's phase 2 ground truth.
Ground truth: the recorded run and its pull request.
Dependencies: U15, U16, U17, U20, U21. The user runs it on the release that carries them.

### U22 Settings changes with log and Undo

Outcome: the core can change one key in the global or a project settings file after checking
the result against the schema, refuses locked keys, writes the log line of spec 50 and undoes a
logged change.
Boundaries: core only; no MCP tool or UI yet. `providers.json` is out of reach by construction.
Acceptance: spec 48 (the check and the scopes), 49, 50.
Ground truth: `cargo test`: a change in each scope, a bad value refused with nothing written, a
locked key refused, Undo, and Undo refused after a later change.
Dependencies: U13.

### U23 `change_setting` for the main agent, live reload

Outcome: `read_settings` and `change_setting` in the main agent's MCP tools; a ledger event and
thread item with Undo for each change; open sessions and workers use reloaded settings from
their next turn or delegate.
Boundaries: workers do not get the tools.
Acceptance: spec 48, 51, 52.
Ground truth: `cargo test` with the fake agent changing `checks.commands.hello` in the project's
file, `run_check hello` working from the next turn on and not after Undo, and a locked key and a
bad value refused; UI test for the thread item's Undo.
Dependencies: U22.

### U24 Settings page

Outcome: the page of spec 53, with the user's own changes going through the same check and log.
Boundaries: styled only through tokens; the UI renders what the core gives it.
Acceptance: spec 53.
Ground truth: UI tests against a recorded log; screenshots light and dark.
Dependencies: U22.

### U25 agent-os version choice

Outcome: settings `agentOs.repo`, `agentOs.ref`, `agentOs.folder`; a managed checkout under
`~/.harness/agent-os/`; the source, commit, refs and a fetch on the settings page.
Boundaries: Harness only reads the checkout; `agentOs.path` keeps working as before.
Acceptance: spec 54, 55.
Ground truth: `cargo test` against a scratch Git repository with two tags; UI test for the
source panel.
Dependencies: U22.

### U26 Resources page

Outcome: the page of spec 56 and the stop of spec 57.
Boundaries: sampling runs only while the page is open.
Acceptance: spec 56, 57.
Ground truth: `cargo test` sampling the fake agent; UI test against recorded samples;
screenshots light and dark.
Dependencies: U17.

### U27 Phase 3 check on the user's machine

Outcome: a week of the user's own threads without opening a settings file by hand, recorded in
`docs/phase-gates.md`. Then release 1.0.
Boundaries: no code change unless the check finds a defect, which then gets its own unit.
Acceptance: spec's phase 3 ground truth.
Ground truth: the record in `docs/phase-gates.md`.
Dependencies: U23, U24, U25, U26, U28, U29, U30, U31, U32.

### U28 Gate patterns that match commands, and agent-locked keys

Outcome: the default `gate.confirmPatterns` and `gate.workerRefusePatterns` match a command
where it starts, including inside a shell wrapper, so arguments such as `--release` or a
search for `mail` do not wait or get refused. The setting `settings.agentLockedKeys` keeps
`gate` and `roles.reviewerOtherProvider` away from `change_setting`.
Boundaries: no change to the run rules or the trust levels.
Acceptance: spec 23 and 49 as of rev 6.
Ground truth: `cargo test` with a table of commands that must and must not match, and a
locked key refused to a thread but accepted from the user.
Dependencies: U23.

### U29 Pinned adapter versions

Outcome: the built-in provider definitions name exact versions of `claude-agent-acp` and
`codex-acp`.
Boundaries: no change to how a provider starts beyond the version.
Acceptance: spec 5 as of rev 6.
Ground truth: `cargo test` that no built-in definition asks for `@latest` or an unpinned
package.
Dependencies: U3.

### U30 Folder picker at thread start

Outcome: the new-thread page picks its project from recent projects or an in-app folder browser
(home folder and drives, folders only, Git repositories with their branch, a filter, up, a
path to paste) instead of a text field.
Boundaries: no change to how a thread uses its folder.
Acceptance: spec 13 as of rev 6.
Ground truth: `cargo test -p harness-core --lib folders` on a scratch tree with a repository,
a detached head and a worktree; UI test browsing to a repository and starting a thread in it.
Dependencies: U11.

### U31 Compact activity lines that name Harness tools

Outcome: the folded activity line is one small, muted line that names the Harness tools in it,
and a finished turn folds its work under one such line above its last message.
Boundaries: the ledger and the events are unchanged; only the view folds.
Acceptance: spec 45 as of rev 6.
Ground truth: `cargo test -p harness-core --lib view`; screenshots light and dark.
Dependencies: U20.

### U32 Stop an agent's whole process tree

Outcome: stopping an agent, or dropping its connection, ends every process it started, on
Windows through `taskkill /T` and on Unix through the agent's own process group. The probe
records a failed `session/load` as a failed resume check instead of marking the provider not
ready. Every process Harness starts runs without a console window on Windows.
Boundaries: no change to when agents start or stop.
Acceptance: spec 5 as of rev 7.
Ground truth: `cargo test -p harness-acp --test client stopping` with a fake agent that
starts a child; `cargo test -p harness-cli --test probe a_failed_resume`.
Dependencies: U2, U3.

### U33 The whole app on the shadcn preset

Outcome: every page (threads, new thread, folder picker, providers, settings, resources) is built
from shadcn/ui components installed with `shadcn init --preset b5eYdLr0c`, light and dark following
the system. The Basis token engine and its default theme are removed; `~/.harness/theme.json`
overrides preset variables.
Boundaries: no change to what a page shows or does; tool calls stay one quiet line and a finished
turn stays folded under one row (U31).
Acceptance: a theme file value changes the look without code; spec 58 (model, thinking and trust
from the composer, from the next turn); spec 59 (workers in one card beside the chat, grouped by
issue); spec 60 (a quiet header, threads under their project).
Ground truth: `pnpm --dir apps/desktop test`; `cargo test` (spec 58 with the fake agent, spec 59's
title and group in the ledger); screenshots of every page, light and dark, in the
pull request.
Dependencies: U4, U31.

### U34 Glass window and the status sidebar

Outcome: spec 61 and 62. The app is called Agent OS where users see it (window title, sidebar);
the repository, crates and installer stay Harness until a release that moves existing installs.
Boundaries: no change to what the thread view, work card or pages do; no release.
Acceptance: threads move between sections as their ledger changes; rename, pin, archive, stop and
open folder work from the menu and right-click; the window has no native frame on Windows and
glass only on Windows 11 with `window.glass` on.
Ground truth: `cargo test` (status, questions, fold time and sort order from ledgers; a sidebar
rename kept when the open session writes its meta); `pnpm --dir apps/desktop test` (sections,
marks, fold, menu, rename, Ctrl+N); screenshots light and dark, glass and solid.
Dependencies: U33.

### U35 Glass pages and the new-thread start page

Outcome: Providers, Resources and Settings sit on the window's glass, with their tables and forms
on raised glass panels instead of white cards. A new thread starts from a page that asks "What
should we work on?": recent projects as cards (plus No project and Choose folder) and one large
composer in the thread's style, with the main agent, model and trust as chips in it.
Enter starts the thread.
Boundaries: no change to what a page shows or does (spec 46, 47, 13 rev 6 hold); no release.
Acceptance: the same picks reach `start_thread` as before; the shared glass looks live in one file.
Ground truth: `pnpm --dir apps/desktop test` (new-thread picks through the chips, Enter starts,
recent project cards); screenshots of the four pages, light and dark.
Dependencies: U34.

### U36 Pickers per provider

Outcome: spec 63. The new-thread page picks provider then model; the Providers page keeps the
models per provider and one reasoning level that the main agent and its workers use.
Boundaries: settings stay generic files (`pickers` section); no release.
Acceptance: an unkept model is not offered and is refused in `delegate`; a set reasoning level
reaches the main agent's and the workers' ACP sessions.
Ground truth: `cargo test` (spec_63 tests in `crates/cli/tests/workers.rs` and the picker test in
`session.rs`); `pnpm --dir apps/desktop test` (provider group, model chip, Providers page
picks); screenshots light and dark.
Dependencies: U35.

### U37 Settings in one dialog

Outcome: spec 64. The three pages become sections of one dialog with its own menu; the sidebar
keeps a single gear.
Boundaries: no change to what each section shows or does; no release.
Acceptance: the gear and Ctrl+, open the dialog; the menu switches sections; closing leaves the
open thread or start page untouched.
Ground truth: `pnpm --dir apps/desktop test` (gear, Ctrl+, menu, close); screenshots light and dark.
Dependencies: U36.

### U38 One group per provider

Outcome: spec 65. Providers are grouped one per panel, each with its own probe and a log of
only its problems.
Boundaries: the probe's checks do not change; no release.
Acceptance: probing one provider keeps the others' results; a failed probe shows in its group.
Ground truth: `cargo test` (`spec_65_one_providers_probe_replaces_only_its_report`);
`pnpm --dir apps/desktop test` (groups, problems only, probe one, probe all); screenshots light
and dark.
Dependencies: U37.

### U39 Resources per thread

Outcome: spec 66. Totals first, then each thread's agents as one group.
Boundaries: sampling and stopping do not change; no release.
Acceptance: totals add up the sampled rows; Stop still reaches the right process.
Ground truth: `pnpm --dir apps/desktop test` (totals, groups, stop, sampling only while open);
screenshots light and dark.
Dependencies: U38.

### U40 Settings in groups

Outcome: spec 67. Settings grouped by section and edited in place; history folded away.
Boundaries: the settings files, log and undo do not change; no release.
Acceptance: an edit reaches `change_setting` with its key; a refusal shows in its row.
Ground truth: `pnpm --dir apps/desktop test` (groups, defaults, in-place edit, refusal, history,
version); screenshots light and dark.
Dependencies: U39.

### U44 Media in the thread

Outcome: spec 68. Images, videos, files and diffs the agent produces show in the thread, and
The user can attach images and files to their messages.
Boundaries: no web previews of links; no change to how turns fold (spec 45 rev 6 holds); no
release.
Acceptance: a named image, folder or file reaches the view as media under its message; a turn's
ACP diffs reach its last message; an attachment is saved, shown in the bubble and sent as an
image block or a path; the media protocol refuses a path the view does not name.
Ground truth: `cargo test` (media lookup, diffs and attachments in `crates/core`, view folding);
`pnpm --dir apps/desktop test` (strip, single image, viewer, file row, diff fold, paste and
send); screenshots light and dark.
Dependencies: U11.

### U45 One thread, kept up with

Outcome: spec 69. Live words and the running line, question cards with close and a typed
answer, steering the queue, calm scrolling, per-thread drafts, Up to recall, Try again, copy and
time on messages, notifications, and `set_title`.
Boundaries: the ledger keeps its events (a closed card is a card answer); no change to folding.
Acceptance: words reach the view before the ledger; a closed card reaches the waiting agent; a
waiting message goes on Send now; `set_title` renames the thread.
Ground truth: `cargo test` (spec_69 tests in `crates/cli/tests/session.rs`, `workers.rs` and
`view.rs`); `pnpm --dir apps/desktop test` (spec 69 cases); screenshots light and dark.
Dependencies: U44.

### U46 More from one thread

Outcome: spec 70.
Boundaries: no change to the gate's rules; a handover starts a new session and keeps the run.
Acceptance: a question answers from keys and from a notification; `/name` reaches the agent as
the playbook; a handed-over thread replies on the new provider; a turn line carries its time.
Ground truth: `cargo test` (spec_70 tests in `crates/cli/tests/session.rs` and `view.rs`);
`pnpm --dir apps/desktop test` (spec 70 cases); screenshots light and dark.
Dependencies: U45.

### U47 Plan, context and steering

Outcome: spec 71.
Boundaries: the plan rule is a gate setting, so the agent cannot turn it off; auto answers only
at trust Auto or Full; Compact keeps the run, its workers and worktrees.
Acceptance: a verifier waits for an approved plan while a reader does not; an approved late
answer lets the next delegate through; Compact starts a new session; a restarted worker's
report names the new one; a thread Harness closed mid-turn offers Continue.
Ground truth: `cargo test` (spec_71 tests in `crates/cli/tests/workers.rs`,
`crates/cli/tests/session.rs` and `view.rs`); `pnpm --dir apps/desktop test` (spec 71 cases);
screenshots light and dark.
Dependencies: U46.

### U48 Fewer gates, quicker start, plain words

Outcome: spec 72.
Boundaries: the run rules stay as they are at trust Ask me; workers keep their gate; the
confirm patterns do not change; an adapter that is not installed still runs through `npx`.
Acceptance: at Auto a change goes without a begun run and the turn ends without a follow-up;
Ask me brings the rules back from the next decision; a turn that waits for the user is not chased;
an installed adapter starts with Node and keeps its arguments; the thread view shows a setting
by name and a worker's provider by name.
Ground truth: `cargo test` (rule_72 tests in `crates/cli/tests/gate.rs`, `adapters` and
`run_gate` tests in `crates/core`); `pnpm --dir apps/desktop test` (spec 72 cases);
screenshots dark.
Dependencies: U47.

### U49 Switching, steering and a fresh start

Outcome: spec 73.
Boundaries: steering goes through the ACP steering request only; an agent without it keeps
the waiting queue. A hand-over, Compact and a fresh session keep the run, its workers and
worktrees.
Acceptance: a message sent during a `wait` turn reaches the fake agent in that turn and
shows as added during it; without steering it waits; a context past `threads.freshAtPercent`
starts a fresh session before the next message; another provider takes over with the model
picked and reads earlier messages with `read_thread`.
Ground truth: `cargo test` (spec_73 tests in `crates/cli/tests/session.rs` and
`crates/core/src/session.rs`); `pnpm --dir apps/desktop test` (spec 73 cases).
Dependencies: U47.

### U50 A fresh task list for new work

Outcome: spec 74.
Boundaries: the ledger keeps every plan; only the view drops a finished one; the gate's run
state is unchanged.
Acceptance: a finished list shows until the user's next message and is gone after it; an
unfinished list stays.
Ground truth: `cargo test` (`a_finished_task_list_clears_when_lucas_starts_something_new` in
`crates/core/src/view.rs`).
Dependencies: U48.

### U51 Media shows by itself

Outcome: spec 75.
Boundaries: the media protocol still serves only files the view names; workers are unchanged.
Acceptance: `show_media` puts an image under the turn's reply and names a missing path; a
Markdown image with spaces and a `file://` URL show the image; a local link renders as words.
Ground truth: `cargo test` (spec_75 tests in `crates/core/src/media.rs` and
`crates/cli/tests/session.rs`); `pnpm --dir apps/desktop test` (`Markdown.test.tsx`).
Dependencies: U50.

### U52 Replies read like documents

Outcome: spec 76a.
Boundaries: only `components/markdown.tsx` and its styles change; raw HTML still renders as
text; the libraries load on first use, so the first paint of a thread is not slower.
Acceptance: a `rust` block is coloured in both themes; a 12-column table scrolls inside its
frame and copies as tab-separated text and HTML; `$$E=mc^2$$` sets as math; `<details>` folds.
Ground truth: `pnpm --dir apps/desktop test` (spec 76a cases in `Markdown.test.tsx`); bundle
size before and after in the pull request; screenshots light and dark.
Dependencies: U51.
Build notes: dependencies `shiki` (the `shiki/bundle/web` highlighter, created once and
cached; themes `github-light` and `github-dark`, switched with the app theme), `katex`,
`remark-math`, `rehype-katex`, `rehype-raw` with `rehype-sanitize` allowing only `details` and
`summary`. New `components/code-block.tsx` (lifted out of `markdown.tsx`, plain text until the
highlighter is ready) and `components/data-table.tsx` (scroll frame, sticky header, Copy that
writes `text/plain` as TSV and `text/html` as a table through `ClipboardItem`). KaTeX's CSS is
imported in the lazy chunk only. Keep U51's rules for local links and images.

### U53 Diagrams

Outcome: spec 76b.
Boundaries: mermaid only; it loads on first use; a broken block never breaks the message.
Acceptance: a flowchart and a sequence diagram draw in both themes; a click opens the viewer
with zoom, Copy source and Save as SVG; a broken block shows its code and the reason.
Ground truth: `pnpm --dir apps/desktop test` (spec 76b cases); screenshots light and dark.
Dependencies: U52.
Build notes: dependency `mermaid`, imported on the first `mermaid` block; `initialize` with
`securityLevel: "strict"`, `theme: "base"` and `themeVariables` read from the app's CSS
variables, again when the theme changes. New `components/diagram.tsx`: renders to an SVG
string, shows it inline (max height as images), and on error falls back to `CodeBlock` with the
message. The viewer (`components/media.tsx`) gets a kind for inline SVG with wheel zoom, drag
to pan, Copy source and Save as SVG (through the existing save dialog command).

### U54 Visual replies

Outcome: spec 76c.
Boundaries: the frame is sandboxed (`allow-scripts` without `allow-same-origin`) and served by
its own URI scheme with a CSP that allows only `media.renderHosts`; Tauri's IPC is not reachable
from it; workers do not get `show_html`.
Acceptance: `show_html` stores a page with a local image inlined and it shows above the reply
after a restart; a page cannot call a Tauri command or fetch a host outside the list; the
theme variables change with the app theme; a page's console error reaches the agent's next
prompt; a chart made with the bundled library draws with the network off.
Ground truth: `cargo test` (spec_76 tests in `crates/core` for storing, inlining and the
scheme's answers; `crates/cli/tests/session.rs` for the tool); `pnpm --dir apps/desktop test`
(frame, height, theme, full window); screenshots light and dark of a chart and a collage.
Dependencies: U51.
Build notes:
- Contracts: `ThreadEvent::Render { id, title, height }`, `ThreadItem::Render { id, title,
  height, at }` placed above the turn's reply when the turn folds (as U51 does for media);
  `MediaSettings` gains `render_max_height` (1200), `render_max_kb` (512) and `render_hosts`
  (empty since U77); `ThreadView.render_max_height`.
- Core: new `crates/core/src/renders.rs`: `store(home, thread, title, html | path) -> id`
  writes `~/.harness/media/<thread>/renders/<id>.html`, inlines `<img src>` that name local
  files as data URIs, refuses a page over `render_max_kb` and anything that is not a whole
  document or fragment of HTML. `mcp.rs`: `show_html` in `thread_tools` only (title required,
  `html` or `path`, `height` 80–`render_max_height`). `session.rs`: a `ThreadTools` branch that
  stores the page and records `Render`; the preamble line on charts. `RenderLog { id, lines }`
  events from the frame are added once to the start of the next prompt.
- Desktop: a `render` URI scheme in `src-tauri` (next to `media.rs`) that serves only stored
  pages of the open thread and `render://lib/chart.js` (Chart.js 4 UMD, bundled as a resource),
  with `Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline' render: <hosts>;
  style-src 'unsafe-inline' <hosts>; img-src data: render:; font-src data: <hosts>;
  connect-src 'none'`. `tauri.conf.json` CSP gains `frame-src render: http://render.localhost`.
  A small bridge script injected into every served page posts its height, console errors and
  Escape to the parent, and takes theme variables from it.
- UI: `components/render-frame.tsx` (`<iframe sandbox="allow-scripts">`, no
  `allow-same-origin`), height from the bridge up to the limit, Open full window in the viewer,
  theme variables posted on load and on change; a `render_log` command records what the bridge
  reports.

### U55 Files open in the app

Outcome: spec 76d.
Boundaries: the media protocol still serves only files the view names; no Office rendering.
Acceptance: a PDF, a 10 000-row CSV (5000 shown, sortable), a Markdown file, an HTML file, a
`.ts` file and an `.mp3` open in the viewer; an `.xlsx` still opens in Windows' app.
Ground truth: `pnpm --dir apps/desktop test` (spec 76d cases); `cargo test` (the scheme serves
the new kinds only when named); screenshots light and dark.
Dependencies: U53, U54.
Build notes: `media.rs` serves PDFs as `application/pdf` so WebView2 shows its own viewer in an
`<iframe>` (CSP `frame-src media:`); the viewer picks a view by extension: `pdf`, `csv`/`tsv`
(own parser, first `media.tableRows` rows, `DataTable` from U52 with sorting), `md` (the
`Markdown` component), `html` (stored through `renders.rs` and shown in `RenderFrame`), code by
extension (Shiki from U52), `mp3`/`wav`/`m4a`/`ogg` (`<audio>`). `MediaSettings` gains
`table_rows` (5000); `media.fileExtensions` gains the code and audio extensions. A file row's
click opens the viewer for these kinds; `.xlsx`, `.docx`, `.pptx` and unknown kinds keep
Open in Windows' app.

### U56 Pictures back to the agent

Outcome: spec 76e.
Boundaries: drawing happens on a copy; the original file is not changed.
Acceptance: boxes, arrows and a note on an image become one PNG in the composer, saved under
`~/.harness/media` like any attachment, and reach the agent as an image block.
Ground truth: `pnpm --dir apps/desktop test` (spec 76e cases); screenshots light and dark.
Dependencies: U55.
Build notes: a drawing layer over an image or diagram in the viewer (an SVG overlay with box,
arrow and text tools, Undo, colour from the theme's primary), and Send, which draws image and
layer onto a canvas, saves the PNG through the existing `save_attachment` command, and puts it
with the note in the composer's pending attachments. No change to the core.

### U57 Review and steer one thread

Outcome: spec 77 to 79. Keep work, decisions, evidence and visual results in the same window.
Boundaries: one running thread, local credentials, user-controlled provider restrictions.
Acceptance: a user can leave, return, inspect the outcome and intervene without losing context.
Ground truth: the repository checks, a scripted ACP turn, a disposable Codex investigation,
and light and dark browser checks for narrow and wide layouts. Check that dismissal never
approves a plan and that later edits invalidate the report.
Dependencies: U56.

### U58 Provider versions

Outcome: spec 80 and 81. Use verified adapters while checking configured updates.
Boundaries: desktop sessions, local version history and the Providers page. No registry discovery.
Acceptance: switching requires a verified candidate. Failure leaves the previous launch usable.
Ground truth: repository checks, versions tests for restart, pin, switch and rollback, and
the Providers UI test for the active version during sync.
Dependencies: U57.

### U59 Parallel desktop threads

Outcome: spec 82 and 83. Start another investigation or edit while a turn is running.
Boundaries: desktop sessions, their controls, settings, sidebar and project isolation.
Acceptance: concurrent threads can use different providers. Stop, steer, pause and follow-ups
only affect their target. A new thread sharing a busy Git checkout gets its own worktree.
Ground truth: repository checks, including the parallel ACP, slot limit, Git isolation,
provider policy and thread navigation tests.
Dependencies: U57.

## Coordinating work across threads

Deliver in order. Phase one covers U61 through U64, phase two U65 through U68 and phase three U69 and U70. Each unit needs repository checks and independent review. Review interactions across all units before release.

### U61 Mission Control

- [ ] Start from the parallel thread baseline at 664d46f.
- [ ] Limit edits to crates/contracts, crates/core, apps/desktop and the associated intent and tests.
- [ ] Open a live overview of projects, main agents, workers and unanswered questions. Open the correct thread from its row.
- [ ] With two projects and a scratch thread, verify status changes and navigation without losing a draft.

### U62 Decision inbox

- [ ] Start after U61.
- [ ] Limit edits to crates/contracts, crates/core, apps/desktop and the associated intent and tests.
- [ ] Answer pending questions across threads with context and recommendations. Keep approval actions distinct.
- [ ] Answer one of two cards with the same local id in separate threads. Only the intended thread changes.

### U63 Proof by criterion

- [ ] Start after U62.
- [ ] Limit edits to crates/contracts, crates/core, apps/desktop and the associated intent and tests.
- [ ] Connect each claim to its check, verdict and inspectable before and after evidence.
- [ ] Open a failed criterion beside a passing one. Missing evidence stays visible and cannot open outside the run.

### U64 Progress warnings

- [ ] Start after U63.
- [ ] Limit edits to crates/contracts, crates/core, apps/desktop and the associated intent and tests.
- [ ] Flag repeated failures without progress and offer explicit intervention.
- [ ] Replay identical failures in one thread and a recovery. The warning clears on progress and never stops another thread.

### U65 Project memory

- [ ] Start after U64.
- [ ] Limit edits to crates/contracts, crates/core, apps/desktop and the associated intent and tests.
- [ ] Share sourced, dated, user approved decisions across providers with correction and removal.
- [ ] Restart and switch provider. Only approved current facts for the same project appear.

### U66 Execution graph

- [ ] Start after U65.
- [ ] Limit edits to crates/contracts, crates/core, apps/desktop and the associated intent and tests.
- [ ] Show dependencies, owners, blockers and controlled retries.
- [ ] A failed prerequisite blocks its dependents. Retrying preserves successful siblings and rejects cycles.

### U67 Conflict detection

- [ ] Start after U66.
- [ ] Limit edits to crates/contracts, crates/core, apps/desktop and the associated intent and tests.
- [ ] Compare active worktrees for overlapping paths and changed contracts.
- [ ] Two checkouts editing one contract trigger a warning that clears when resolved. Unrelated projects stay separate.

### U68 Checkpoints

- [ ] Start after U67.
- [ ] Limit edits to crates/contracts, crates/core, apps/desktop and the associated intent and tests.
- [ ] Inspect snapshots, compare, branch and restore isolated changes.
- [ ] Fork from a prior checkpoint. A later manual edit prevents unsafe restoration.

### U69 Model recommendations

Removed before 1.0 by U78.

- [ ] Start after U68.
- [ ] Limit edits to crates/contracts, crates/core, apps/desktop and the associated intent and tests.
- [ ] Compare measured outcomes by task and suggest eligible models with enough evidence.
- [ ] Sparse history yields no recommendation. Explicit provider selections and project restrictions always win.

### U70 Bounded queue

Removed before 1.0 by U78.

- [ ] Start after U69.
- [ ] Limit edits to crates/contracts, crates/core, apps/desktop and the associated intent and tests.
- [ ] Schedule approved work within time, resource, concurrency and action limits.
- [ ] Replay expiry, restart, blocked dependencies and revocation. No duplicate starts or unauthorized actions occur.

### U60 Stop a blocked turn and request independent review

Outcome: spec 84 and 85. Show why a run cannot finish and let Harness arrange the review.
Boundaries: the existing run gate, desktop thread, ledger and ACP reviewer. No remote approval,
merge or change to provider configuration.
Acceptance: stop without a retry loop or completion. A review starts once, in its own session,
and can be requested again after failure or restart. Only current verified evidence can finish.
Ground truth: repository checks including the scripted blocked review, old thread recovery,
documented obstacle and desktop action tests.
Dependencies: U59.

### U64 Preserve verified provider choices during sync

Outcome: spec 80 and 81. A failed manual check leaves another verified version available.
Boundaries: provider history, probe identity, npm version selection and desktop sync.
Acceptance: require an exact three part npm version to pin or restore. Recheck reports without
a matching launch identity. Explicit sync reads the current configuration without a restart.
Ground truth: repository checks and the versions, adapters, sync_reloads and scripted ACP tests.
Dependencies: U58.

### U71 Continue after independent review

Outcome: spec 86 and 87. Resolve required findings and verify the current unit automatically.
Boundaries: Harness review routing, gate, thread controls, evidence scope and web links.
Acceptance: P1 and P2 return to the lead for correction and fresh review. P3 is report only.
Never replay a stale report. Open pull requests in the system browser from either thread link.
Ground truth: repository checks including the scripted review cycle, legacy refresh, priority
classification, system link validation and desktop link tests.
Dependencies: U60.

### U72 Check the resolved adapter launch

Outcome: spec 80 and 81. Use only a probe that matches the executable and arguments a session starts.
Boundaries: saved provider history, desktop provider selection and explicit sync.
Acceptance: installing the same version under Node requires a fresh check when the previous
approval was for npx. Preserve the selected version during verification.
Ground truth: repository checks and the restart, installation and version selection tests.
Dependencies: U64.

### U73 Audit agent guidance and enforce repository boundaries

Outcome: repository rules become CI checks in `.github/policy.test.mjs` and a unit registry
in `units.json`. Shorter agent guidance.
Ground truth: `node --test .github/policy.test.mjs` and the repository checks.
Dependencies: none.

### U74 Clarify decisions, worker progress and recovery across the desktop

Outcome: decisions from the sidebar, worker status and narrow layouts.
Ground truth: repository checks and the desktop tests.
Dependencies: U61, U62.

### U75 Reduce repeated work details and preserve answers during interruptions

Outcome: answers survive an interruption and finished threads go quiet.
Ground truth: repository checks and the desktop tests.
Dependencies: U74.

### U76 Release the project memory lock when a save ends

Outcome: a child process that inherits the lock file never holds the lock.
Ground truth: `cargo test -p harness-core memory`.
Dependencies: U65.

### U77 Review fixes before 1.0

Outcome: spec 88 to 92, from the code review of 13 December.
Boundaries: desktop thread admission and archiving, worktrees, project memory, project
settings, the review loop and the render policy.
Acceptance: a waiting or paused thread keeps its checkout; parallel threads share memory and
settings; archiving removes a worktree only when nothing can be lost; review fixes stop at
`gate.reviewRounds`; no render host by default.
Ground truth: repository checks, the worktree tests and
`review_fixes_stop_after_the_configured_rounds_and_wait_for_lucas`.
Dependencies: U59, U65, U71.

### U78 One way to run workers in 1.0

Outcome: spec 93. Remove model recommendations (U69) and the bounded queue (U70).
Boundaries: crates/contracts, crates/core, the desktop thread controller, the project panel
and their tests. Checkpoints (U68) stay as they are, without new work.
Acceptance: workers start only through the main agent and the user's Run again. The project
panel shows routes without a suggestion. Settings files that still name
`workers.recommendationSamples` load as before.
Ground truth: repository checks.
Dependencies: U77.

### U79 Reuse projects and attach files on the first turn

Outcome: Choose a saved project from New thread and include a screenshot in the first message.
Boundaries: Desktop project picker, first message composer and desktop commands.
Acceptance: A chosen folder survives restart with empty thread history. Searching by name
or path and selecting a project leaves the draft intact. Opening the menu leaves the
composer in place. Only attachments still shown at submission reach the first turn.
Ground truth: Desktop tests, browser layout and restart checks, and repository CI.

### U80 Let the user revise or close work

Only direct user instructions may replace a registered check. Keep the previous
check and instruction, retire affected workers and require current evidence.
An explicit closure preserves incomplete results. Archive after the reply.
Ground truth: `cargo test user_decisions` and repository checks.
Dependencies: U78.

### U81 Keep handwritten source files readable

Limit new handwritten files to 500 physical lines. Existing larger files must not grow.
Generated TypeScript bindings are excluded. Split by responsibility.
Ground truth: node --test .github/policy.test.mjs and repository checks.

### U82 Separate conversation from work and continue active plans

Answer questions without a run. Refresh idle chat baselines before a new message.
Continue a current partially completed plan only on actual progress and within the
follow-up budget. Never continue paused, blocked or unapproved work.
Ground truth: scripted conversation and plan progression tests plus repository checks.

### U83 Share worker capacity across threads

Default to four active workers across projects using the same Harness home.
Honor smaller project limits and release capacity on cancellation and termination.
Ground truth: competing admissions across independent pools and repository checks.

### U84 Keep active work running when the Windows window closes

Hide the main window on close during active work. Keep an accessible tray icon until restored.
Do not prevent normal exit when idle. Restore the same webview and draft.
Ground truth: tray lifecycle tests and desktop build.

### U86 Keep unfinished plans open across turns

Remember progress by revision and keep partial work open across idle turns.
Ground truth: replay and exhausted-budget tests and repository checks.

### U87 Enforce lower project limits across sessions

Count existing reservations after reducing capacity. Share the local ceiling across parallel threads.
Ground truth: slot contention and reduced capacity tests and repository checks.

### U85 Review project pull requests and linked issues in Harness

Read GitHub PRs, changes, linked issues and checks from the active project.
Bind explicit merge to the reviewed repository, target and head. Keep drafts local.
Ground truth: repository parsing, ordering, stale merge and UI tests. No live merge in tests.

### U88 Show only actionable information in chat

Collapse work details by default and keep controls, approvals and drafts accessible.
Use the thread pause action for Stop and keep model, reasoning and trust controls visible.
Ground truth: chat interaction tests, wide and narrow previews, repository checks.

### U89 Recover from a busy ACP session before sending

Open a fresh provider session with a bounded handover only on an explicit load conflict.
Never retry a prompt or replay a side effect. Keep manually paused work paused.
Ground truth: scripted busy load, handover and pause tests plus repository checks.

### U90 Bound overnight work and prevent idle sleep on AC

Recognize a night request and optionally a local stop time. Pause the thread on expiry.
Prevent idle sleep only during requested work with adequate mains power. Release on completion.
Ground truth: deterministic request, cutoff and power tests plus repository checks.

### U91 Match local verification to the reviewed revision

Keep the reviewed Git stamp and local media from the active verified report.
Label records from a different revision or working diff as outdated. Files stay local.
Ground truth: report, file replacement, branch and UI tests plus repository checks.

### U92 Retain the original deadline through queued follow ups

Keep the admitted deadline when more instructions arrive during a night assignment.
Prevent work from silently rolling into tomorrow after expiry.
Ground truth: cutoff tests, native smoke check and repository checks.

### U93 Find project issues by text

Search on submit, keep number lookup direct and read the selected issue before preparing a task. Keep search results scoped to the current project.

Ground truth: Git view tests cover delayed results, selection and direct numbers. Run repository checks.

### U94 Recover waiting messages without replaying a sent turn

Preserve unsent messages and attachments across a restart. Claim each batch before dispatch. Never infer permission to repeat a dispatched turn. Keep holds and deadlines.

Ground truth: restart, concurrent claim, failure and pause tests plus repository checks.

### U95 Reject recordings that predate a clean checkout

Apply the checkout time even when verification starts after the branch change. Preserve before images.

Ground truth: compare older recording and baseline against a clean Git checkout.

### U96 Use an approved reserve model on a rejected worker request

Honor role and provider specific user approvals. Switch once on a quota refusal before any action, check picker limits and live model, and leave other work alone.

Ground truth: scripted ACP rejection, unapproved and partially started turns, model and provider restrictions.

### U97 Approve a night assignment and reserve account quota

Before a night assignment, edit the brief, confirm a stopping condition and optionally keep a percentage of the active account quota. Check reported quota before each prompt. Preserve the stricter limit through queued work.

Ground truth: check approval and cancellation, deadline and reserve parsing, missing quota, account windows and automatic hold with a scripted provider.

### U98 Restore the last view and reading position

Preserve the sidebar, active section, draft selection, reading position and open Git review on restart. Refresh mutable data and leave newer changes unreviewed.

Ground truth: reload the example workspace in a browser and inspect the view, scroll, draft and selection. Check closing the review clears the saved dialog.

### U99 Review a project without leaving the active thread

Open Git from the sidebar using a project and a visible target thread. Keep the current composer untouched during review. Prepare issue text as a draft and only send review notes on explicit submission.

Ground truth: open a different project, preserve the current view, read and prepare an issue, and check the addressed thread.

### U100 Set aside a named assignment without stopping its siblings

A plain request to skip one current task stops its workers and keeps builder changes isolated. Do not select ambiguous matches or questions. An unrelated request to stop must never approve, close or delete pending work.

Ground truth: scripted parallel workers, cancellation, preserved worktree and unrelated task completion.

### U101 Answer side questions in the active conversation

Route explicit side questions and independent read requests through a reader with no write, command or project MCP access. Keep the main assignment and thread focus intact. Render answers in place, including after reload.

Ground truth: scripted parallel reader and simultaneous active builder, role restrictions, negative intents and view replay.

### U102 Keep draft permissions and review media separate

Restore draft trust and validate saved attachment paths on restart. A Git review for another project may play its own media while the active conversation refreshes. Release access on close.

Ground truth: scoped media and draft recovery tests and repository checks.

### U103 Distinguish a direct close from quoted or conditional examples

Only explicit closure or cancellation may supersede a live assignment. Recognise a direct status update and reason alongside closure, preserving existing outcomes.

Ground truth: shared Swedish and English examples across Harness and Beta, including quoted, negative and conditional messages.

### U104 Choose the work to resume

Expose unfinished tasks when paused. Retain prerequisites and relay explicit exclusions to the lead.

Ground truth: selective resume tests, including dependent work.

### U105 Continue overnight work after a builder finishes

Return new builder results to the lead during an active approved night run. Avoid repeated notifications, paused tasks and user decisions. Report reversible decisions in collapsed details.

Ground truth: check continuation eligibility, limits and stop conditions. Verify the decision disclosure.

### U106 Remember merges and surface active issue assignments

Keep a compact per-repository record of merges performed here. Include issues delegated from Git across unfinished project threads without uploading their contents.

Ground truth: restore merged entries after reopening the project. Exclude other repositories, closed work, and unsubmitted issue drafts.

### U107 Collect late builder results across turns

Carry undelivered results over worker wait intervals and user replies without integrating paused work or replaying an already delivered result.

Ground truth: scripted delayed completion, interrupted integration and once-only delivery tests.

### U108 Resolve GitHub from the project remote

Use the current branch's configured remote, then origin, then a sole remote. Resolve Git URL rewrites. Route GitHub reads and merges to the selected host, retaining the reviewed repository identity. Require a known GitHub CLI host before contacting a custom server. Leave the app updater unchanged.

Ground truth: temporary repositories with multiple remotes, detached branches, URL rewrites, enterprise and public GitHub URLs, and refusal to merge after a host change.

### U109 Keep typing responsive in long threads

Reuse unchanged conversation rows while editing a draft. Keep new replies, bookmarks, editing and attachments live.

Ground truth: change a draft without reading an existing reply again, append a reply and verify it appears with the draft intact. Compare input costs on short and long histories.

### U110 Remember the project map choice

Outcome: #137 first use. A thread stays usable while Harness offers local project mapping.
Boundaries: project preference, thread prompt and project menu. Indexing and map browsing follow separately.
Ground truth: decline, reopen and enable later. Check no map files on decline, no write on open,
independent same-named folders, and a stale decline after another thread opted in.

### U111 Keep the window responsive during agent activity

Keep streaming updates local to the running turn. Reuse unchanged conversation rows across snapshots. Bound overlapping reads, keep the latest changes visible and read the sidebar off the window thread.

Ground truth: exercise streaming, nested history changes, bursts, cancellation and recovery. Compare frame intervals in a production build while scrolling, clicking and editing during agent activity.

### U112 Keep local Rust builds small across worktrees

Limit debug information and incremental files for local development and tests. Retain the release profile, keep the target directory isolated, and allow explicit debugging overrides.

Ground truth: compare clean Clippy and test compilation output sizes with the old settings. Verify a repeated unchanged build reuses outputs and run the complete repository checks.

### U114 Inspect web apps and isolated prototypes (#139)

Open a loopback development server or a stored HTML render beside its thread. Choose a viewport. Interact with the frame or inspect visual regions without activating the page. Edit and send comments together with the target, view identifier and viewport coordinates. Invalidate selections on load, resize or return to interaction. The view identifier tracks a local session, not a source revision. In place live edits are invisible to the sandbox host.

Check that Inspect blocks frame input and Interact restores it. Verify that feedback stays with one thread and view. Native capture and recording follow separately.

### U117 Explore in the composer (#138)

Rust owns the thread mode. Work remains the default. Keep the discussion when switching. Block project writes and unsafe delegation in Explore. Require an explicit switch before implementation.

Check switching in an existing thread and refusing direct and delegated writes. Document editing and branching follow separately.

### U121 Keep a bounded goal through restart (#141)

Register one project run with `Bounded goal: outcome | criterion | criterion` in the first stage check. Use one or more distinct criteria. Each criterion needs a matching verified claim and current treatment. The existing review rules still apply.

Keep the prior check with each user decision. A new acceptance list separates criteria with `|`. Reuse evidence only for criteria present through every revision since capture. Goal, scope and checkout changes require fresh checks.

Restart after replacing one criterion. Check the history, reject a missing, stale or failed result and finish only with current evidence and review.

### U125 Keep approval actions reachable beside Latest

Give Latest its own row above the composer. Keep the existing jump to the end of the conversation.

At 400 by 800, scroll the sample thread until the approval actions reach the bottom of the visible conversation. Verify Latest leaves Allow, Refuse and Decide later unobstructed. Click Latest and verify the conversation reaches the end.

### U126 Verify reports against the linked thread checkout

Keep each linked checkout's evidence in its own `.harness/evidence/<run>` folder. Give the beta report command that folder and set `code` to the absolute thread checkout path in `evidence.json`.

Build and check a report with both beta versions. Reject another checkout, a missing stamp and a changed diff. Keep the main checkout untouched.

### U127 Deliver delegated results to the lead

Return current delegated reports to the lead when workers finish during ordinary or overnight work. Let the lead decide what to do while other checks remain open. Keep permissions and required reviews in force.

Ground truth: deliver unread builder, reader and reviewer results once. Skip replaced assignments and stopped work. Give user messages, questions and pauses priority.

### U128 Verify that stopping an agent stops its child

Have the fake agent's child connect to a loopback listener and hold the connection open.

Ground truth: wait for the connection before stopping the supervisor. Require EOF within the read timeout. A surviving child keeps the socket open and fails the test.

### U129 Continue corrections after review

Give the lead one follow up for unfinished corrections. Review the checkout named in the independent review check. Keep manual recovery when work stalls or a blocker needs a decision.

Ground truth: deliver findings without a user message, finish a correction on the next turn and request a fresh verdict. Change a linked checkout while the project stays unchanged. Reject the old verdict and stop on repeated unchanged evidence.

### U130 Reduce thread startup latency

Show the submitted message and let the user draft or submit follow-ups during checkout. Deliver them in order once the thread has an ID. Keep checkout ownership and parallel limits intact. Avoid unnecessary history reads and use parallel Git checkout for isolated threads.

Ground truth: hold launch open, edit a follow-up, resolve or reject launch and verify both drafts. Verify isolation for held folders and simultaneous threads. Measure interactive feedback and workspace readiness separately against T3 Code. Report unmeasured stages and do not infer a tenfold improvement from a Git microbenchmark.

### U131 Compare thread orchestration with T3 Code

Depends on U130. Measure new and existing conversations, navigation, input, stop, resume, renderer load and single and parallel workspace preparation. Keep the T3 Code measurements fixed. Aim for one tenth of the reference on every measured interval.

Ground truth: run the Windows performance check and the repository checks. Fail the performance check if any flow lacks valid samples. Enforce both the reference median and p95 for every flow except three simultaneous starts (`parallel`), whose timings are temporarily advisory. Preserve checkout ownership, slot limits, search, reading position and draft isolation. Report missing coverage and overruns explicitly.

### U132 Show approval actions in Windows notifications

Use an action index in each toast and resolve the selected answer against the original question. Keep the thread open action for a click outside an answer.

Verify both answers and invalid actions. Trigger a permission request in the desktop app on Windows. Check that the notification is accepted and Refuse still reaches the agent.

### U133 Prepare a busy checkout during composition

Depends on U131. Let a global opt-in prepare one detached copy while the user writes in a busy repository. Keep normal admission, verify the copy on send, retain changed files and fall back to ordinary startup when the copy cannot be used. Publish a new ledger with the selected model and trust in its initial metadata.

Ground truth: check opt-in, single ownership, cancellation, stale HEAD and policy, ignored files, changed index flags, ordinary and prepared gate stamps. Keep the existing cold and parallel measurements. Report preparation time separately from the warm start and compare the warm start to the same fixed T3 Code workspace limit.

### U134 Reduce prepared checkout latency

Depends on U133. Profile send through adoption with a prepared checkout. Target a median below 74 ms on the reference fixture. Keep fresh validation on send and allow a send or project change to interrupt optional index refresh waiting.

Ground truth: run the fixed Windows comparison, report median and p95 separately from preparation and combined cost, and run repository checks. Verify changed confirmation rules, interrupted preparation, changed or hidden files, stale HEAD and policy, and cancellation.

### U135 Check evidence against the reviewed worktree

When an independent review names a registered worktree, require the summary and treatment artifacts to cover changes in both that worktree and the thread project.

Ground truth: change a linked checkout without changing the thread project. Renew the verdict and reject tests captured before the edit. Repeat with a clean committed checkout. Accept refreshed results in both cases. Do not mark the thread project's pull request as verified by a review of a different checkout.

Restore a tracked edit or replace its contents without changing its timestamp. Reopen the thread before and after renewing the verdict. Require fresh tests in both cases.

### U136 Preserve thread drafts during asynchronous operations

Keep text and saved attachments with the originating thread when a save, edit, delivery recovery, stop or failed send completes after navigation. Keep newer draft content and wait for pending file saves before sending. Surface failed saves in that thread and reject edits or removals after the waiting queue changes.

Ground truth: defer each operation across a thread switch and verify the restored message and files on return. Check that the other thread is untouched and that a stop returns complete waiting messages. Reject a save after returning and require acknowledgement before sending. Remove a queued entry in another window and confirm a stale edit cannot take its successor.

### U137 Notify each pending decision and expire stale tool approvals

Notify once per new card when the app is in the background. Keep each action tied to its original card and never send a late permission as a new user message. Hide expired permissions on restart and record their expiry only after acquiring the thread.

Verify foreground to background transitions, concurrent questions, duplicate refreshes, out of order snapshots, stale tool calls, restart and late ordinary answers.

### U138 Keep delayed thread starts bound to the selected conversation

A new thread or rerun that completes after navigation refreshes the list without taking over the current conversation. Keep the visible thread and its actions on the same ID. Submit a pending start only once and allow a retry after failure.

Ground truth: defer a start and a rerun, select another thread and fail any attempted read of the late thread. Send from the visible conversation and verify its ID. Submit with Enter and click while waiting, reject the request and verify a single retry succeeds. Visit Settings or return to New during a start and clear only the submitted draft on success.

### U139 Cancel pending ACP file requests with their prompt

Stop incoming permission and file requests waiting at the gate when their session is cancelled or the agent connection closes. Never apply a late approval to a stopped prompt. Allow fresh requests on the next prompt.

Use the scripted agent to block a real file write at either gate. Cancel or stop before answering and verify the file stays absent. Confirm the next prompt can write with fresh approval.

### U140 Refresh worker launches in resumed sessions

Use the latest verified launch and its matching probe for new worker tasks, including when a desktop session reopens before a background check finishes. Keep the current lead and active agent processes in place.

Ground truth: open a session when a newly installed adapter invalidates its old report. Reject the old identity. Accept a worker after verification without reopening. Invalidate the launch again and refuse further tasks. Cover publication between opening a session and adopting it.

### U141 Show a subject on execution permission requests

Depends on U139. Prefer the actual command, then use a matching live tool title for display only. Say when a provider supplied neither. Never use a cached label for authorization.

Verify that the question and gate record name the same tool. Keep titles isolated across sessions, calls and prompts. Check that the request still requires a decision.

### U143 Verify Explore independently of the Work gate

Store the read-only ACP mode proven by the probe separately from the write gate. Only offer Explore for the verified launch. Keep Work on its original gate and reject a missing or changed Explore mode before continuing.

Ground truth: probe Codex and Claude with installed adapters, confirm separate Work and Explore modes and an unchanged checkout after real read-only investigation. Test stale launches, missing proof, runtime mode loss and both composers.

### U144 Keep interrupted work out of Done

Depends on U137. Use the same interruption rule for Mission Control and the thread. When a pending permission expires after restart, keep unfinished work under Needs attention until the user continues it.

Replay an interrupted permission before and after automatic expiry. Verify normal completion, live turns, open questions, errors, cancelled turns and orphan workers.

### U145 Integrate Windows reliability fixes without prepared checkout changes

Integrate U135 through U141, U143 and U144 on top of U112. Preserve existing thread startup and checkout behavior. Keep the prepared checkout and performance comparison changes in their own pull request.

Ground truth: run the repository checks on the combined tree. Test delayed starts, queue edits after switching threads, expiry of stale approvals, interruption after restart, cancellation of pending requests, worker launch changes, evidence freshness and separate Explore mode validation. Record live Windows evidence separately from scripted checks.

### U146 Accept Claude's plan mode for Explore

Depends on U143. Claude's `plan` mode blocks writes inside the agent and asks only to leave the mode, so the probe gate never sees an edit to refuse. For plan mode, require a successful control write, a refused mode switch during the read-only challenge and an absent target file. A refused edit or client write still qualifies when the file is absent. A turn that did nothing leaves Explore unverified.

Ground truth: a fake agent with Claude's modes (`default`, `acceptEdits`, `plan`) passes the probe with `plan` as its Explore mode and `default` as its gate mode. Codex and the existing fakes keep their modes.

### U147 Readable diagrams and movable windows

Spec 76f to 76h. A `diagram` fence with JSON that Harness lays out for the thread's width, the preamble telling the main agent when to use it, `show_html` pages without inner scrollbars, and one movable window for diagrams, pages, pictures and files.

Ground truth: layout tests at 480 and 1100 px with no overlapping boxes, arrows on right angles that start and end on their boxes and cross no other box, and labels clear of each other; the thread tests for opening, moving and closing a window with Esc; screenshots of the preview thread light and dark. On Windows: a long flow from a real thread reads without zooming, and a tall `show_html` page has no scrollbar inside the thread.

### U148 Keep the window smooth while threads work

The user felt the whole app stutter: moving the window, typing, and while an agent writes. Remove the
causes found by profiling. Animate the working meter with transforms, so a running thread no longer
lays out and repaints the window every frame. Drop backdrop blur from the composer and panels, which
nothing scrolls behind. Use Mica for the glass by default and keep Acrylic as `window.material`.
Show code and diagrams in streamed words as plain text until the message is complete. Save the
reading position once per frame instead of on every scroll event.

Ground truth: in the browser preview with `?stream`, an idle running thread lays out only when
something changes, and scrolling and typing keep 60 frames per second. The user confirms on Windows 11
that dragging the window, typing and streaming feel smooth.

### U149 Preserve instructions and current evidence through a full working day

Keep follow-ups and draft text independent across launch delays, refusal and restart.
Persist prompts and in-turn delivery separately. Require inspection when receipt is
uncertain. Validate restored provider choices without silently expanding permissions.
Check the recorded evidence against the current checkout and show missing and retired
criteria. Transfer changed history ranges with a complete fallback on lost revisions.

Reproduce the lost correction, exercise both scripted leads and reject old builder work
after a changed decision. Compare what survived a native restart with the ledger.
Measure 20, 200 and 2,000 rounds with and without worker transcripts. Record field
outcomes separately in [the phase log](../../docs/phase-gates.md).

### U150 Integrate desktop visuals, Claude Explore and checkout timing

Combine U146, U147, U148 and the same-host Git measurement with U149. Preserve diagrams
through streaming and support retry arrows on a single step. Leave editing keys with the
composer while a reference window is open. Keep both absolute and host-adjusted timings
visible and reject an unattempted write as evidence for Explore.

Verify in one build with the scripted Claude and Codex probes, a live-to-finished diagram,
a picture next to an active composer, and cold starts on Windows. Track real account
and Windows compositor observations separately.

### U151 Invoke the selected work skill by reference

Use the session's agent-os checkout as the source for `work` and explicit playbooks.
Replace the startup instructions from U10 and subsequent prompt additions with the
single invocation in spec 15. Keep permissions, review and evidence checks in Harness.
Expose the host's gate and display capabilities in the relevant MCP tool descriptions.

Check the exact ACP message, the skill returned over MCP, a beta fetch during a thread,
resuming, compaction, busy recovery, a failed checkout and switching from Explore.

### U152 Verify Gemini through Google Antigravity ACP

Implement spec 94 for the built-in agy provider. Start each process in its own
ACP directory, check the installed server and account, and test the actual Work
invocation through HTTP MCP in a temporary project. Verify both file and terminal
refusals separately in each mode. Bind the results to the current launch.
Enable Google's concurrent prompt only after a successful steering probe.
Exercise failures, login, recovery, cancellation and steering with the scripted
provider. Use the private Windows account checks for real signed-in evidence.

### U153 Show each result once and open it in a desktop window

Cover specs 68, 75 and 76. Combine repeated paths when building a turn for display,
including older ledgers. Keep authored colours in standalone pages and offer theme
defaults for fragments. Open results in individual system windows with access to
their selected files or page. Return marked pictures to the original draft.
Check duplicate tool calls with a final link, replay, browser colours, window
movement, keyboard controls, annotation, thread isolation and cleanup on exit.

### U154 Get Agent OS Work from main in Settings

Extend specs 54 and 55 with one action to fetch and select the official Work plugin.
Keep local folders and custom repositories until the user switches. Validate the
checkout before saving the source, record one change with Undo, and refresh the
available playbooks. Check first use, migration from the old plugin, failed
downloads, locked settings and existing sessions.

### U155 Deliver standalone visuals and respect Agent OS evidence verdicts

Cover specs 22, 40, 75 and 76. Route standalone pages and diagrams through
show_html. Distinguish new documents outside source control from project edits.
Honor the selected Work report and protect code verification, checkout freshness,
explicit goals, existing reviews and permission prompts. Exercise a blocked
browser observation, direct output, a mixed turn and a new turn.

### U156 Standalone Harness with optional skills

Cover specs 95 through 97. Test ordinary chat, edits and worker delegation without
Agent OS, migration of old threads, provider discovery, on-demand reads, safe
resources, draft approval, explicit named saves and version restore. Exercise the
GitHub installer and the presentation skill in light and dark themes.

### U157 Command permissions in Settings

Cover spec 98. Exercise routine GitHub issue edits in a shell loop, separate
merge, deletion and force push, and test compound commands, trust levels,
worker limits, named checks, migration, next-turn reload and reset.

### U158 Order threads by user messages and track background work

Cover spec 61. Check ordinary messages, steering, waiting batches and late
delivery in the sidebar. Track provider helpers until their last update,
including after the lead returns. Check cancellation, restart, pending
questions and writing to the lead during background work.

### U165 Start threads on a schedule and wake them from pull requests

Cover specs 99 and 100. Check due times across days, missed runs, re-enabling, restarts and
busy slots. Check pending, failed and repeated checks, the limit on attempts, comments by
strangers and by the agent itself, and threads that are running, paused or archived. Drive the
desktop app with the scripted agent and a scripted GitHub CLI. The tray menu needs a Windows run.

### U166 Difference, steps and choice as parts of a reply

Cover spec 101. Check drag, touch, scrolling past, keys and rest positions, pictures by relative
and Windows paths, in a folded turn and after the turn has shown them, missing pictures, invalid
content, and picks beside other words in the draft. Measure frame times while dragging on a slowed
phone-sized page. Look at both themes from 360 px. Map, chart and timeline come later.

### U167 Several questions on one card

Cover spec 102. Check one to five questions, a worker's card, going back, a question passed over,
written answers, leaving the rest to the agent, answering later while writing to the agent, a late
answer after a restart, a failed send, and the same card in a project's chat. Look at both themes
from 340 px.

### U168 Dictate in the message field

Cover spec 103. Check words that change, the caret in the middle of a text, marked text, typing before,
after and in unfinished words, sending with words on their way, a second press, a failed or missing
engine, and leaving the thread. Look at both themes. The microphone and the engine need a Windows run.
