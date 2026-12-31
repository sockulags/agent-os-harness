---
intent: 2026-12-harness
rev: 7
built_on: intent@3
status: draft
---

# Run agent-os work from one desktop app, with any of my agents as the main agent

## Summary

Harness is a Tauri app with a Rust core that owns threads, the ledger, the gate and settings. Agents
are processes it starts and stops over ACP: Claude Code through `claude-agent-acp`, Codex through
`codex-acp`, Gemini through `agy acp`. Agents get agent-os playbooks and Harness tools back over a
Harness MCP server. The gate sits in Harness's ACP client, so the beta's rules hold for every
provider without host-specific hooks.

Rev 1 specified phase 0 and rev 2 phase 1; both are built and released as 0.1.0. Rev 3 adds
phase 2, workers. Phases 3 and 4 stay outlined at the end and get their own behavior sections in
later revs. The design document holds
the reasoning.

## Decisions

| Topic | Decision |
| --- | --- |
| Shell and core | Tauri, Rust core in one process |
| Provider connection | ACP for all three; `codex app-server` only if the probe shows ACP missing something |
| Main agent | Chosen among the same agents that can be workers |
| Autonomy | Set by the playbook (agent-os beta); merge, deploy, data deletion, force-push, messages and tracker writes need the user's yes |
| Away from the desk | Beta's `autonomous-run`; schedules and watched pull requests start work in the open app (spec 99, 100) |
| Settings | Files: global under `~/.harness`, one per repo that overrides; the main agent edits them with a log and Undo; it never touches provider connections |
| agent-os | Read as is, from a chosen version (tag, branch or local folder); never changed by Harness |
| Look | shadcn/ui with the user's preset `b5eYdLr0c` (Base UI, stone, teal, Outfit, Tabler icons), Tailwind v4; components are copied into the app, so nothing tracks an outside design system; `~/.harness/theme.json` can replace any preset variable without a code change (rev 7, replaces the Basis engine) |
| First version | One thread, one playbook, workers |
| First test repo | A real web app, where the beta ran |
| Updates | Signed auto update from the first release; installs when the window closes, never mid-turn |
| Data in the thread (spec 76) | Rendered by the app: Shiki, KaTeX and mermaid loaded on first use; pages an agent draws go through `show_html` into a sandboxed frame on Harness's own `render` scheme, never into the app's own page; Chart.js is bundled for offline charts; MCP Apps wait until a provider sends them over ACP |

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
   (rev 6) The built-in provider definitions name an exact adapter version, never `@latest`,
   so the adapter the probe checked is the one threads run. A newer adapter comes with a
   Harness release, or through `providers.json`, and the probe runs again.
   (rev 7) Stopping an agent stops every process it started too (the `npx` wrapper, Node, the
   provider's own server), so nothing keeps running or keeps a session locked. A failed
   `session/load` in the probe fails the resume check only; the agent stays ready.
   No process Harness starts (agents, checks, Git) opens a window of its own on Windows.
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
- Deferred until the user has time to test (decided 2026-12-07), and not blocking phase 1: on their
  Windows machine, `harness probe` with real Claude Code, Codex and Agy, the matrix committed;
  version 0.1 installed from the GitHub Release; 0.2 arrives by auto update. Recorded in
  `docs/phase-gates.md` with date and versions.

## Behavior: phase 1, one thread

Phase 1 runs one thread at a time with one main agent and no workers. The main agent follows the
agent-os beta's `work` skill as it is on the user's chosen checkout; Harness changes nothing in
agent-os. Where the beta tells the agent to run `node <plugin>/scripts/gate.mjs`, Harness gives it
MCP tools that do the same, and the gate lives in Harness instead of a host hook.

### Starting a thread

13. When the user starts a thread, they pick the main agent among the providers the latest probe shows
    as ready, and optionally a project folder. Without a folder the thread runs in a scratch folder
    under the Harness home and can still read files the user names.
    (rev 6) They pick the folder without typing a path: from the projects of earlier threads, or by
    browsing folders inside the app from their home folder or a drive, where Git repositories show
    their branch. The system's own file dialog is not the way in.
14. The main agent's session starts in the mode the probe recorded as the provider's mode for
    write turns. A provider without one cannot be picked as main agent, and the picker says why.
15. On the first prompt of each fresh Work session, invoke the agent-os `work` skill by
    reference through `harness.read_playbook({"path":"SKILL.md"})` and pass the user's message.
    Keep the skill body, generic workflow instructions and trust reminders out of the prompt.
    Preserve requested playbooks, attachments, saved preferences, relevant memory and handovers.
    Use the checkout from 54 and 55 for the entry and its files. Refuse an unreadable entry
    before starting. A successful `session/load` reuses context. A fresh session after a
    handover or failed busy load gets one invocation. Explore gets none.

### Harness MCP server

16. Each session gets Harness's MCP server over HTTP on `127.0.0.1`, with a token for that session
    only, passed in `session/new`. No extra process runs for it. A request without the session's
    token is refused.
17. Tools in phase 1:
    - `read_playbook(path)`: a file under the agent-os checkout's `skills/work/`, such as
      `playbooks/investigation.md` or `tools/how.md`. Paths outside it are refused.
    - `begin_stage(journey, stage, run?, baseline?)`: the beta's `gate.mjs begin`. Refused until
      the agent has written its task list (an ACP `plan` update), as the beta refuses it.
    - `end_run()`: the beta's `gate.mjs end`, for a run that changed no file.
    - `gate_status()`: the open run, its stages, what the gate will refuse next and why.
    - `ask_user(question, options?)`: shows the user a card in the thread and returns their answer.
      The agent's turn waits; nothing else in the thread runs meanwhile.
18. The probe gets a ninth check: the agent calls a Harness MCP tool over HTTP and gets its
    answer. A provider that fails it cannot be main agent.

### Gate

The rules are the beta's, enforced on what Harness sees over ACP: permission requests, client file
writes, tool calls and the git working tree.

19. Before the run has begun, an edit, delete or move (by tool kind, or a client file write) is
    refused, except under `.agent-os/evidence/<run>/`. The refusal reaches the agent with the
    beta's wording and the tool to call.
20. When the stage is `bug-fix`, `perf-issue`, `hillclimb`, `refactoring` or `visual-parity`,
    `begin_stage` needs a `baseline` that exists under the run's evidence folder.
21. A file that changed in the working tree before the run began makes `begin_stage` refuse until
    the change is undone, as in the beta.
22. When a turn ends while the run's rules are unmet (a run that changed files has no current
    evidence report, or a run is open and neither ended nor paused), Harness sends the agent one
    follow-up prompt naming what is missing. After two such prompts in a row the turn ends and
    the thread shows the user what was missing.
    Standalone presentations via show_html and new documents outside source control
    do not need an implementation run. A render grants no verification credit. A project
    edit in the same turn still needs evidence. Respect Agent OS delivery decisions.
    An inconclusive claim may describe only the missing observation and blocks verification.
23. A shell command that merges, deploys, deletes data, force-pushes a shared branch, sends a
    message or writes to a tracker waits for the user's yes on a card, whatever the agent's mode.
    The patterns are a setting.
    (rev 6) A pattern matches the command itself, not a word in its arguments: it starts where
    a command starts (the start, after `;`, `&&`, `|`, `(`, a quote, or inside a
    `bash -c`/`pwsh -Command` wrapper), so `cargo build --release` or `rg mail` do not wait.
24. Every gate decision, with its reason, is in the ledger.

### Ledger and resume

25. Each thread has an append-only ledger `~/.harness/threads/<id>/ledger.jsonl`: the user's
    messages, the agent's message and thought chunks, tool calls and their updates, permission and
    gate decisions, MCP tool calls, cards and answers, turn ends, usage. The thread view is built
    from it and nothing else.
26. After Harness restarts, the thread list shows earlier threads. Opening one replays its ledger,
    restarts the agent with `session/load`, and the run's gate state continues where it was.

### Thread view

27. The thread view shows the conversation, tool calls folded to one line each, the run's journey
    and current stage, gate refusals and cards. The user can send a message while no turn runs, stop
    a running turn, and answer a card.
28. The agent process stops after `agents.idleStopSeconds` without a turn and starts again, with
    `session/load`, on the next message.

## Ground truth: phase 1

- `cargo test` covers 16 to 26 against the scripted fake agent, which gains an MCP client so it
  can call Harness's tools.
- The UI tests cover 13, 14, 27 against recorded ledgers.
- On the user's machine, when they have time (not blocking phase 2): the beta's `investigation` run end
  to end in a real project with Claude as main agent and again with Codex, each ending in `end_run` with
  the gate's log showing every stage begun. Recorded in `docs/phase-gates.md`.

## Behavior: phase 2, workers

Phase 2 lets the main agent hand work to workers, as the beta's playbooks say ("hand the code to
one subagent", "a reviewer subagent with `tools/check.md`"). A worker is an ACP session of any
ready provider, started and owned by Harness, so a builder can be Codex while the reviewer is
Claude. Still one thread at a time.

### Roles and providers

29. The setting `roles` maps each beta role (reader, builder, verifier, reviewer, judge) to a
    provider and, optionally, a model. A role without an entry runs on the main agent's provider.
    The repository's `.harness/settings.json`, when present, overrides the global settings key by
    key, so a project can say "builder: codex" without changing other repos.
30. A worker's model is set over ACP when the provider offers a model choice for the session.
    When it does not, the worker runs on the provider's default, and the ledger says so.
31. With `roles.reviewerOtherProvider` true (the default), a reviewer may not run on the
    provider of any builder in the same run. `delegate` refuses it and names the setting.

### Delegating

32. New MCP tools for the main agent:
    - `delegate(role, brief)`: starts a worker and returns its id at once. The worker's first
      prompt is the beta's `worker.md`, then `workers/<role>.md`, then the brief, all read by
      Harness from `agentOs.path`, so the rules reach every provider.
    - `wait_workers(ids)`: returns each worker's state, and for a finished one its last message
      as the report, the files it changed and its usage. It waits at most
      `workers.waitSeconds` (default 45, under the shortest provider tool timeout) and then
      returns the ones still running as running; the agent calls it again.
    - `stop_worker(id)`: cancels a worker's turn and stops its process.
    - `accept_worker(id)`: applies a finished builder's changes to the thread's project working
      tree. It refuses when the working tree changed the same files since the worker started,
      and lists them.
    - `run_check(name)`: runs a check named in the setting `checks.commands` (a map from name
      to command, usually in the repository's file) in the thread's project folder, saves its output under
      the run's evidence folder as `checks/<n>-<name>.log`, and returns the exit code and the
      last `checks.tailLines` lines. Only named checks run; the agent cannot pass a command.
33. At most `workers.maxParallel` workers (default 2) run at once; a `delegate` beyond that waits
    in a queue and says so in `wait_workers`.
34. A worker's process stops when its turn ends. A fix round is a new `delegate` with the first
    brief, the later instructions and the earlier report, as the beta says.

### Where workers work

35. A builder works in its own git worktree under `~/.harness/worktrees/<thread>/<worker>`,
    created from the thread project's current commit plus its uncommitted changes. Other roles
    work in the thread's project folder.
36. Worktrees are removed when the run ends, unless `workers.keepWorktrees` is true. A thread
    without a project folder cannot start a builder; `delegate` says so.

### Worker gate

37. Every worker is refused, without a card, what `worker.md` forbids: merge, deploy, data
    deletion, force-push, push, opening a pull request, tracker writes and messages. The patterns
    are the setting `gate.workerRefusePatterns`.
38. Reader, reviewer and judge may change no file. A verifier may change files only under the
    run's evidence folder. A builder may change files only inside its worktree.
39. A worker's `ask_user` is refused with the beta's wording: make the choice, say what was
    chosen and why.
40. The run rules of spec 22 grow by the beta's code rule: a run that changed code needs
    `tools/deslop.md` and `tools/no-comments.md` read through `read_playbook`, and a reviewer
    worker started, before its report counts.

### Ledger, evidence and view

41. A worker's events are in the thread's ledger, tagged with the worker's id. A thread's
    ledger stays the only source for its view.
42. When a run ends, Harness writes `.agent-os/evidence/<run>/harness.json`: each worker's role,
    provider, the model it really ran on and whether the model was set, its result, and each
    `run_check` with its exit code. This is Harness's form of the beta's `runs.jsonl` line.
43. The thread view shows each worker as one row (role, provider, state, files changed) that
    opens its own transcript. The user can stop a worker from its row.

### Extra MCP servers

44. The setting `mcpServers` lists extra MCP servers (stdio or HTTP) handed to the main agent
    and to the roles each entry names. This is how Basis tools reach a thread, without Harness
    depending on Basis.

### A thread the user can work in (rev 4, after the user looked at the phase 2 screenshots)

45. The thread view folds the steps between two messages into one activity line that counts
    what happened (files read, edits, commands, Harness calls, thoughts) and opens to the single
    steps. Gate refusals, cards, stage markers and errors stay on their own lines. The task list
    shows once, its latest version, above the conversation.
    (rev 6) The line is as quiet as it can be: small, muted text on one line that opens on click.
    It names the Harness tools it holds, such as `begin_stage` or `delegate ×2 · wait_workers`,
    instead of counting them as Harness calls. When a turn ends, everything in it except its last
    message, open cards, errors and settings changes folds under one such line above that
    message; inside it, each run of steps is again one line.

46. Starting a thread, the user picks the main agent's model and thought level (reasoning effort)
    among those the probe saw the provider offer in its ACP config options, or leaves the
    provider's defaults. The thread keeps the choices and sets them again when the session is
    loaded after a restart.
47. Starting a thread, the user picks a trust level, kept with the thread: `ask` (every change and
    every command of the main agent waits for their yes on a card, once the run rules allow it),
    `standard` (only commands matching `gate.confirmPatterns` wait) or `full` (no command
    waits). The run rules and the worker refusals hold at every level. The setting
    `threads.defaultTrust` (standard) is preselected.

## Ground truth: phase 2

- `cargo test` covers 29 to 42 with the scripted fake agent as main agent, builder and reviewer
  in a scratch git repository, including a builder refused outside its worktree and a reviewer
  refused on the builder's provider.
- The UI tests cover 43 and 45 to 47 against recorded ledgers; `cargo test` covers the folding
  of 45, the model of 46 with the fake agent's model option, and each trust level of 47.
- On the user's machine (the phase gate): a `feature` journey in a real project delivered to a pull
  request, with the builder and the reviewer on different providers, recorded in
  `docs/phase-gates.md`.

## Behavior: phase 3, settings

The user never opens a settings file by hand: they ask the main agent in a thread, or use the
settings page, and every change can be undone.

### Changing settings

48. The main agent gets `read_settings()`, which answers the effective settings of its thread and
    says which keys come from the project's file, and `change_setting(key, value, reason, scope)`.
    `key` is a dotted path such as `roles.builder.provider`; `scope` is `global`
    (`~/.harness/settings.json`) or `project` (the thread's `.harness/settings.json`), global by
    default. Harness checks the new settings against the settings schema before it writes; a
    value that does not fit is refused with the reason and nothing changes. The project's settings
    file is Harness's own: the gate does not count a change to it as a change to the project.
49. Harness never changes provider connections (`providers.json`, sign-ins) and refuses the keys
    listed in the setting `settings.lockedKeys` (by default `updates` and `mcp`). The lock list
    itself is always locked.
    (rev 6) The keys in `settings.agentLockedKeys` (by default `gate` and
    `roles.reviewerOtherProvider`) are refused to the main agent but not to the user on the
    settings page, so an agent cannot loosen its own gate. That list is always locked to the
    agent too.
50. Every change, by the agent or by the user, is one line in `~/.harness/settings-log.jsonl`: when,
    who (the thread or the user), the file, the key, the value before and after, and the reason.
    Undo writes the value from before back, as a new line that names the line it undoes. Undo is
    refused when the key has changed since, and says by which line.
51. A change made in a thread is also a line in that thread's view, with an Undo button.
52. Harness reloads the settings after every change. Open threads use the new values from their
    next turn on, and new workers from their next `delegate`.

### Settings page

53. The settings page shows the effective global settings, the log with an Undo button on each
    change that can still be undone, and where the files are. The user can change a value there; it
    goes through the same check and log as the agent's change, with the user as the author.

### agent-os version

54. The settings `agentOs.repo`, `agentOs.ref` and `agentOs.folder` name where Work comes
    from: a Git repository, a tag or branch, and the folder inside it that holds `skills/work/`.
    Harness keeps its own read-only checkout of that ref under `~/.harness/agent-os/` and reads
    the work skill there. `agentOs.path`, when set, wins: a local folder Harness reads as it is.
55. The settings page shows the source in use with its commit, lists the repository's tags and
    branches, and fetches the newest commit of the chosen ref on request. Each commit Harness
    uses gets its own read-only folder: a thread reads the folder of the commit in use when it
    started or was opened again, and a fetch never changes the files of a thread that is open.
    **Use latest main** sets up `sockulags/agent-os` on `main` with the plugin at
    `plugins/agent-os-work` even with no previous source, a local override or an older
    beta folder. The switch checks that the Work skill is readable, respects locks,
    and records a single change that the user can undo. **Fetch newest** updates the
    selected version. A failed download leaves the existing selection usable.

### Resources

56. A resources page lists every running agent process (main agents and workers) with its
    provider, thread, role, memory and CPU, and Harness's own process, sampled every
    `resources.sampleSeconds` while the page is open.
57. The user can stop an agent process from that page; its thread or worker then reads stopped,
    as with the stop buttons in the thread.
58. In an open thread, the user can pick another model, thought level or trust level from the
    composer. It holds from the next turn: a running turn keeps what it started with, a new model
    or thought level restarts the agent with `session/load`, and the thread's file keeps the pick.
59. A thread's workers sit in one quiet card beside the chat. Each step is one row: a dot, what
    it does in plain words (the `title` the main agent gives `delegate`, else its role), and the
    model at the end. Grey is not started, teal pulsing is working, green is done, amber waits for
    the user, red is stuck. Steps the main agent gives the same `group` (an issue or unit) sit under
    one row that carries the most urgent dot, or a check once every step is done, and opens to
    show its steps. A review round and its fixes are steps like any other. A step opens to its
    summary, and from there to its change and transcript. When the card appears, the chat column
    narrows smoothly to make room. In a thread narrower than about 56rem the card folds into a chip
    in the header (a dot per row and a count) that drops the card down over the chat, leaving the
    chat's width alone, until the user clicks outside it.
60. A thread's header holds only its title, and the work chip in a narrow thread. Where the work
    stands, in plain words ("Bug fix · working") and in the beta's own names (run, journey,
    stage), the project path and the token count are a hover on the title. The main agent's task
    list sits in the work card: open while no worker has started, then folded at its foot.
    Threads sit in the sidebar by where they stand (spec 61).
61. The sidebar groups threads as Waiting for you, In progress and Done. The core works out each
    thread's status from its ledger and from whether its turn or a worker runs now: open questions
    (cards with no answer in a turn that has not ended) make it waiting, an error after the user's
    last message makes it stuck, a live turn, worker or provider helper keeps it in progress, anything else is
    done. A row is the title on one line and the project below it; a running thread shows a small
    meter at the project line's end, a waiting one the number of questions, a stuck one "!". On
    hover the mark gives way to ⋯, the same menu as right-click: Pin, Rename, Stop (running only),
    Open folder, Archive; threads that do not run also get a quick Archive. Pinned threads come
    first in their section, then the latest user message. Use submission time for queued messages
    and include steering. Tool, worker and agent progress never change that order.
    Done threads whose latest user message is older than
    `threads.foldDoneAfterHours` fold under "N older than a day". Archived threads leave the
    sidebar and keep their folder. New thread is the + in the sidebar's first row and Ctrl+N;
    Providers, Resources and Settings are icons at its foot.
62. The window is named Agent OS and draws its own frame: no native title bar, the window buttons
    in the chat header's row, the header draggable, and Windows 11's snap layouts on the maximize
    button. On Windows 11 the whole window is one sheet of glass when `window.glass` is on, made of
    `window.material`: Mica by default, or Acrylic, which also blurs the windows behind but lags
    while the window is dragged or resized; on Windows 10 it paints the same tone solid. Sidebar
    and chat sit on the same sheet, divided by hairlines; only the open thread's row, the work
    card, code blocks and the composer are raised. The background is a faint teal light in the
    top-left corner and a light grain.
63. Pickers offer fewer, better choices. The new-thread page picks provider and
    model in one menu, as a thread does: the kept models under each provider's name, and an
    unfit provider with its reason instead of models. On the Providers page the user picks, per provider, which of the probed models the
    pickers and `delegate` offer (`pickers.<provider>.models`; empty means all). Reasoning is
    picked in the composer, beside the model: a new thread starts on the level last picked for
    the provider, and a change in a thread holds for that thread from the next reply. A thread
    that has not picked one runs at `pickers.<provider>.reasoning`, else the provider's default.
    When the model does not offer the level, the composer names the one it runs on. A worker on
    the main agent's provider runs at the thread's level; on another provider it runs at that
    provider's default. A `delegate` naming a model the provider does not keep is refused with
    the ones it keeps.
64. Providers, Resources and Settings live in one dialog over the open page, with a small menu of
    its own on the left. The sidebar's foot has one gear that opens it (Ctrl+, does too); Esc or
    the close button returns to the thread or start page as it was. Resources samples only while
    its section is open.
65. The Providers section shows one group per provider: its name (capitalised), its status and
    its own Probe button, then only what went wrong (failed checks with their detail; nothing
    when all is well), then its limits, one per line, and its models as buttons that turn on and
    off what the composer shows. Every check and the adapter are one click away on the last line. A provider that is not installed
    is one line after the others, with how to install it one click away; its checks, sign-in and
    adapter are not shown, unless an adapter Harness manages needs the user. Probing one provider replaces only its report in the
    last probe; Probe all still probes them all. One probe runs at a time.
66. The Resources section shows what the app uses in total (memory, CPU, agents), then one group
    per thread with its agents: role, provider, memory, CPU and Stop. Process ids and the app's
    own row are not shown; the app is counted in the total.
67. The Settings section starts with the Agent OS version (a version list, Fetch newest and the
    commit). Then the settings come in one group per section, each row a readable name and its
    value, edited in place and saved on Enter with the reason "Changed in settings"; a refused
    value stays in the row with why. Defaults are muted. Locked keys, the pickers (on Providers)
    and file paths are not shown. The history of changes, with Undo, is folded away at the end.
68. Media in the thread. When the agent's message names an existing image, video or folder of
    images (an absolute path, or one relative to the project), the images show under the
    message: one image on its own, larger (never above its own size); several as a row of
    thumbnails (`media.thumbnails`, 4) and "+N" for the rest. A folder lists at most
    `media.folderLimit` (200) of its images. Other named files with an extension in
    `media.fileExtensions` show as a row with name and size that opens the file in Windows'
    own app. Image blocks the agent sends are saved under `~/.harness/media` and shown the same
    way. A click opens a separate desktop viewer with the path, "n / total", arrows and the
    arrow keys, Show in folder, Copy path and Esc. Edits the agent made in a turn (ACP diffs) show
    under its last message, one folded line per file with its added and removed line counts,
    that opens to the diff. The user adds images and files to a message by pasting, dropping or
    the paperclip (at most `media.attachmentMaxMb`, 20 MB each); they are saved under
    `~/.harness/media`, show above their bubble, and reach the agent as image blocks when it
    accepts them and as paths otherwise. The app serves only files the thread view names, and
    links stay plain links with no web preview.

69. One thread, kept up with (the user, 2026-12-10). While a turn runs the agent's words and
    thoughts show as they arrive (at most every `threads.liveRefreshMs`, 120), and a line says
    how long the turn has run and the step it is on. A question card lists its options one per
    row, always takes a typed answer, and has a close button: the agent hears that the user closed
    it (a gate reads it as no), and a card nothing waits for is only marked closed. A waiting
    message can go now (the turn stops and the waiting messages go), be taken back to edit, or
    be removed; Stop brings waiting messages back to the composer. The view does not jump to
    the bottom while the user reads further up; a "Latest" button takes them there. Each thread
    keeps its unsent text; Up in an empty composer brings back their last message; a turn that
    ended in an error offers Try again. Messages show their time and a copy button on hover.
    When the window is not in front and a thread starts waiting, stops on an error or is done,
    Windows shows a notification (`threads.notify`). The main agent names the thread with
    `set_title` once it understands the work.

70. More from one thread (the user, 2026-12-10, round two). The trust level `standard` reads as
    Auto. Keys 1–9 answer the open question and Esc closes it, unless the user is typing. A
    downloaded update shows as "Restart for <version>" at the sidebar's foot. "Run again"
    (sidebar menu, and under a finished turn) starts a new thread with the same project, main
    agent, picks and first message. `/` in the composer offers the agent-os playbooks;
    `/name rest` asks the main agent to read and follow `playbooks/name.md`. The user can change
    an earlier message and send it again; the agent hears which message it replaces. A
    notification says what happened in the thread's words (the question, the error, the
    reply's first line); on Windows a question with at most `threads.notifyButtons` (3)
    options offers them as buttons, and a click on the notification opens the thread. A
    permission or a plan offers only "Review in thread", since the notification cuts it. The
    work card shows what a running worker is on. A folded turn says how long it ran and its
    tokens. The user can hand the thread to another main agent: a new session that first reads
    the latest `threads.handoverMessages` (30) messages; the run and its workers stay. Pasted
    text of `media.pasteAsFileLines` (40) lines or more goes as a text file.
71. Plan, context and steering (the user, 2026-12-10, round three). Before it delegates any
    worker but a reader, the main agent shows its plan with `propose_plan`: a card with the
    steps, which also become the task list. "Run it" approves it; any other answer is the
    change the user wants. With `gate.planFirst` (on) the gate refuses `delegate` of other roles
    until the run's plan is approved. A question can name the option the agent recommends;
    with trust Auto or Full, an open question with a recommendation is answered with it after
    `threads.autoAnswerMinutes` (10), and the card says it was answered for them. A small ring
    in the composer fills with the main agent's context, as its `usage_update` reports it; a
    click shows the numbers and, when no turn or worker runs, Compact: the main agent goes on
    in a fresh session of the same provider that reads the latest messages and the task list
    first. In the work card the user can write to a running worker (its turn stops and goes on
    with their words) and run a worker's task again, on the same or another model; the earlier
    worker stops and its report names the new one. A turn or workers that Harness closed show
    Continue. A running thread with no new line in the ledger for `threads.stallMinutes` (10)
    shows that it may be stuck, with Nudge and Stop, and notifies once.
72. Fewer gates; the trust level decides (the user, 2026-12-12: "ta bort onödiga grindar,
    modellval styr behörighet"). The agent-os beta's run rules (no change before
    `begin_stage`, the playbook steps in the task list first, no change before the run began,
    `gate.orchestrateOnly`, `gate.planFirst`, the code rule, the evidence report before the run
    ends, and a builder's changes only into a begun run) hold at trust Ask me only. At Auto and
    Full the main agent answers questions and makes small changes itself; `begin_stage`,
    `end_run`, `propose_plan` and the evidence report stay available, and a check runs without
    a run (its output goes to the evidence folder's `checks/`). What waits for the user is then
    only what the trust level says: at Auto the commands matching `gate.confirmPatterns`, at
    Full nothing. A begun run at Auto or Full stays open until `end_run`. The gate enforces
    the current permissions and reports them through `gate_status`. No
    follow-up chases a turn that ended to wait for the user's answer, and a run at Ask me that
    changed nothing ends quietly with the turn instead of asking for `end_run`. Workers keep
    their own gate (a builder writes only in its worktree; `gate.workerRefusePatterns`). The
    npm adapters are installed once under `~/.harness/adapters` in the background and then
    start with Node directly instead of `npx`; until the install is done, and when it fails,
    `npx` runs them. The thread view speaks plainly: a setting by its readable name (the key
    on hover), a worker's model by the name the pickers show (its provider when none was set),
    the main agent's own helpers as "helper", the task list without the playbook's name, gate
    rows as "Not allowed" and "Asked you", and no rows for a stage that began or a run that
    ended.

73. Switching, steering and a fresh start (the user, 2026-12-12, after looking at T3 Code). The
    model chip lists, under the thread's own models, the models of every other main agent
    the user can pick, one group per provider; picking one hands the thread to that provider with
    that model (spec 70), from the next message. While a turn runs those choices wait for it. A
    new main agent, after a hand-over, Compact or a fresh session, reads the thread as numbered
    messages (the user's, the main agent's naming its provider, and finished workers' reports):
    the user's first message, then the latest, as many as fit in `threads.handoverChars` (24000)
    characters and `threads.handoverMessages`. A message longer than a quarter of that is cut,
    and the agent is told which numbers it did not get; the Harness tool `read_thread` gives
    any of them in full by number. While a turn runs, Enter puts the user's message into that
    turn when the agent takes steering (the ACP `_session/steering` request, which Claude's and
    Codex's adapters offer); with `threads.followUp` set to `queue` it waits for the turn
    instead, and Ctrl+Enter does the other. A message that goes in shows in the turn, marked
    as added during it; one the agent cannot take, or that comes as the turn ends, waits as
    before. Send now on a waiting message puts it into the turn the same way, and stops the
    turn only for an agent without steering. When the user sends and the main agent's context is
    at least `threads.freshAtPercent` (85, 0 turns it off) full, the main agent first goes on
    in a fresh session of the same provider, as Compact does, and the thread says the context
    was full.

74. A fresh task list for new work (the user, 2026-12-12). When the user writes after every step of
    the main agent's task list is done, the work card drops that list, so the next piece of
    work starts with an empty one; a list with steps left stays. The main agent is told to
    begin a new task list for new work rather than add to a finished one.

75. Media shows by itself (the user, 2026-12-12: images often came as a link, and showed only when
    they asked). The main agent has `show_media` with paths (absolute or from the project): the
    files, any kind, and folders of images show in the thread at once; it hears which paths
    were not found. The `show_media` description explains how to display local files. Paths
    also count inside Markdown links and images, angle-bracketed targets with spaces, and
    `file://` URLs. Each path appears once per turn across tool calls and links, including
    when reopening a thread. The same file can appear again on a later turn. Media stays
    under the turn's reply when the turn folds. Local links and Markdown images show as
    their words. Web links stay links.

76. Data in the thread (the user, 2026-12-12, after looking at T3 Code: "important to me").
    What an agent shows, the user sees in the thread without opening a file. Five parts, built in
    this order; each stands on its own.
    a. Replies read like documents. Fenced code is coloured by its language (Shiki, loaded on
       first use, the theme following light and dark). A table wider than the column scrolls
       sideways inside its own frame, its header stays, and a copy button gives it as
       tab-separated text and as an HTML table, so it pastes into Excel or a mail as a table.
       `$…$` and `$$…$$` set as math (KaTeX). `<details>` from the agent folds. Raw HTML
       otherwise stays text.
    b. Diagrams. A fenced `mermaid` block draws as a diagram in the thread's colours, loaded on
       first use. A click opens it in the viewer (spec 68) to zoom and pan, with Copy source and
       Save as SVG. A block that does not parse shows as code with the parser's reason.
    c. Visual replies. The main agent has `show_html(title, html | path, height)`: a
       self-contained page (a chart, a comparison, a mockup, a collage of screenshots) that shows
       above its reply, `media.renderMaxHeight` (1200) high at most, scrolling past that, with
       Open full window. It is stored under `~/.harness/media/<thread>/renders` so it stays when
       the source moves, local images named in it inlined. It runs in a sandboxed frame served
       from its own scheme: scripts run, but it cannot reach the app, Harness's commands or
       other files, and it reaches the network only for `media.renderHosts` (empty by
       default, spec 92). HTML files and complete documents retain browser styling and
       their own palettes. Fragments and documents with `<meta name="harness-theme">`
       inherit the thread's light and dark theme as CSS defaults (`--background`,
       `--foreground`, `--muted`, `--border`, `--primary`, `--chart-1` to `--chart-6`, fonts
       and radius). The page's own declarations take priority. A bundled chart library is
       served at a fixed path inside the frame, so a chart works offline. Errors the page
       logs reach the agent with its next message. The `show_html` description covers charts
       and the native diagram format. Use `show_media` for saved pictures. Only the main
       agent can use `show_html`. Workers' reports can name a page for it to show.
    d. Files open in the app. In the viewer, a PDF shows in WebView2's own PDF view; CSV and TSV
       as a table (the first `media.tableRows` (5000) rows, sortable, with the count); Markdown
       rendered; HTML in the same sandbox as c; text and code coloured; audio with a player;
       images zoom and pan. Office files and anything else keep Open in Windows' app. A file row
       under a message opens the viewer for these kinds instead of Windows' app.
    e. Pictures back to the agent. In the viewer the user can draw boxes and arrows on an image or a
       diagram and add a note (a visual reply is first saved as a picture by the agent); Send
       puts the marked-up picture and the note in the composer as an attachment.
    f. Diagrams that read at their real size (the user, 2026-12-15, after a mermaid flow drew as a
       strip of tiny boxes). A fenced `diagram` block holds JSON with groups, nodes (label, note,
       kind, accent) and edges; Harness lays it out itself for the thread's current width:
       groups are bands from top to bottom, steps run left to right and wrap into balanced rows,
       arrows run on right angles through the gaps and never through a box, and labels sit
       clear of each other. The text keeps one size; a narrow thread gets more rows, not
       smaller type. The drawing uses the app's typeface and colour tokens and follows the
       theme. A block that does not parse shows as code with the reason.
    g. Nothing in the thread scrolls inside itself. A `show_html` page grows to its own
       height and is scaled to fit when wider than the thread; one taller than
       `media.renderMaxHeight` folds behind Show all.
    h. Each diagram, page, picture or supported file opens in an independent desktop
       window. The user can move it to another monitor, resize or maximize it, and keep
       using the thread. Esc closes the focused viewer. Each window retains access to
       its selection when the user changes threads. Annotations return to the original
       draft. A page opens as a fresh copy while the inline version keeps running.
       A diagram opens at full size along its roomier side, with Fit to see all of it.
    Not in this spec: interactive MCP Apps (later, once a provider sends their UI over ACP), a
    built-in browser, window captures.

## Ground truth: phase 3

- `cargo test` covers 48 to 52 and 54: changes checked, written to the right file, logged and
  undone; locked keys refused; a session using a changed value on its next turn; a checkout of a
  ref in a scratch repository.
- The UI tests cover 51, 53, 55 and 56 against recorded data; screenshots light and dark.
- On the user's machine (the phase gate): a week of their own threads without opening a settings file
  by hand, recorded in `docs/phase-gates.md`. Then 1.0.

## Behavior: one thread through review

77. U57 replaces the timeout and optional verification rules in 71 and 72. Trust controls when
    actions need permission. Closing a plan never approves it. Workers can post a question without
    holding the main turn. A changed run needs current, verified claims, artifacts and a review
    before completion at every trust level. A blocked check stays visible.
78. Apply both global and project provider restrictions to the main agent and workers. Show the
    effective route, why it was chosen and changes affecting future work. Never substitute a
    different provider for an explicit choice.
79. In a single thread show the goal, stage, plan, worker activity and report. Open the diff on
    demand. Keep a diagram or HTML result visible while writing. Support search, bookmarks,
    local drafts and a return notice. A pause preserves pending guidance and allows manual edits.
    Resume reconciles the checkout. Refuse undo when the accepted change cannot be isolated.

## Behavior: provider versions

80. Open with the last verified launch and its matching report. Check new configured adapters
    in the background. Keep an existing verified version until the user switches. A candidate
    must pass the same gate and MCP requirements as a main agent.
81. Sync one or all configured adapters, skipping pinned and already verified versions.
    Retry failed checks on explicit sync. Allow pinning and rollback for exact npm versions.
    External executables follow the local installation. A changed launch configuration must
    not inherit approval from another one.

## Phase 4. Parallel threads

82. Start up to `threads.maxParallel` active desktop threads (default three, minimum one).
    Count a thread with unfinished workers once. Keep the existing worker limit per thread.
    Each thread owns its queue, controls, live text, cards and processes. A full desktop
    still accepts follow-ups in active threads. Keep drafts when a start is refused.
83. A new thread overlapping a busy Git checkout starts in a separate persistent worktree
    from HEAD. Keep the selected subdirectory and provider restrictions. Show the separate
    checkout and leave integration to the user. Refuse overlapping work without Git and
    never silently relocate an existing conversation. Scratch directories are independent.

84. A current report with an INCONCLUSIVE claim, a concrete missing reason and a valid
    treatment can stop a turn as blocked. Show the obstacle in the thread and keep the run
    open. Refuse completion until every check is verified. Missing, stale or failed evidence
    still needs correction.
85. Harness starts one independent reviewer when required by the gate or a documented
    pending review. Use the existing reviewer route, plan permissions and a new ACP session
    without the lead transcript. Preserve the findings through restart. Offer Start review,
    a link to the reported GitHub pull request when known and a way to continue with findings.
    A report alone never grants approval. Recheck the checkout and evidence before completion.

86. In the desktop app return required P1 and P2 corrections to the lead, then review the
    changed checkout with a fresh reviewer. Continue automatically after a clear review.
    Report P3 findings without requiring edits, approval or another review. Respect stops,
    holds, provider restrictions and existing permissions. Do not retry an unchanged failure
    indefinitely. A review concerns the current unit and its checks, excluding deferred work.
87. On opening a thread with an unresolved pre-upgrade change request, refresh that review
    once against the current scope. Never invent a user message. Both the review card and
    message links open web addresses in the default browser.

88. A thread that waits for the user (a question, a plan, a documented obstacle, an error) or
    that they paused still owns its checkout. A new thread in the same Git checkout then
    starts in its own worktree. Reopening a thread keeps the rule of spec 83.
89. Project memory and the project's `.harness/settings.json` belong to the checkout a
    parallel thread's worktree came from, so every thread of a project reads and writes the
    same decisions and settings, also when Git ignores the settings file.
    The project picker, thread rows, Git projects and Run again name that project too. A
    thread's worktree is never offered as a project of its own.
90. Archiving a thread removes its separate worktree when nothing can be lost: no
    uncommitted or untracked files, and its commit is on a branch or tag. Otherwise the
    worktree stays.
91. Automatic review fixes (spec 86) stop after `gate.reviewRounds` rounds (default three)
    without a message from the user. The thread then shows as blocked and waits for them.
92. A visual reply loads nothing from the network unless `media.renderHosts` names the host.
    The list is empty by default.
93. In 1.0 workers start only through the main agent, or when the user runs a worker's task
    again. There is no separate work queue and no model suggestion from completion history:
    a worker that finished is not evidence of a good result.

94. Gemini runs through Antigravity CLI in the project's directory, including for
    resumed threads and workers in separate checkouts. The user can check sign-in or
    start Google sign-in explicitly. The provider probe verifies HTTP MCP and the
    short Work entry from spec 15. Work requires observed editor and command refusals
    in Default mode. Explore requires independent evidence for both in a read-only
    candidate mode. A previous single-path approval cannot enable either.
    Before sending a message into a running Gemini turn, verify that an instruction
    receives a reply and returns its marker once. Otherwise use the queue.
    Do not repeat a message whose delivery is uncertain.

95. From 0.9.0 there is one conversation. This supersedes earlier mode selectors,
    automatic Agent OS entry, stage enforcement, evidence requirements and automatic
    review cycles. Keep permissions, provider checks, delegation, saved work and history.
    An old read-only conversation resumes with Ask me in a new provider session.
96. Offer optional skills from the active provider, checkout and shared library. Give
    agents concise metadata and load instructions on request. Only the main agent
    can propose shared skills through Harness. Activation needs a reviewed draft
    or explicit one-time user instruction for that name. Support manual editing,
    GitHub updates, disabling and restoring versions. No package is a prerequisite.
97. The editable present skill helps agents create responsive visual replies that
    inherit the chat theme. Preserve the colours of standalone documents.

98. Settings offers Allow, Ask and Deny for each command category across
    projects. Auto honors the strongest match. Deny also applies in Full and
    Ask me. Existing choices survive the upgrade. A user can restore defaults
    without editing JSON. Agents and project files cannot set these choices.

99. The user can schedule threads by local time and weekday. This supersedes "no scheduled
    threads". Every run is a new thread under the ordinary permissions. A due run starts at
    most once, also after a crash, and never beside the previous run. A run missed the same day
    is caught up; earlier ones are skipped and reported. There is no server, so nothing runs
    while Harness is closed.
100. A thread can watch a pull request. Failed checks, once all have finished, and comments from
    people with access to the repository wake it when it is idle. Each revision and comment
    counts once. Three failed revisions in a row stop the wakes for checks. The agent's own
    comments, other people's and closed pull requests never wake a thread. GitHub text is
    passed on as information and grants nothing.
101. A toolbox of parts for replies (the user, 2026-12-29: "it is the free parts I am after",
    and afraid that it becomes too much). An agent uses a part without being asked, when it
    replaces a paragraph the user would otherwise read; at most one in a reply, and most
    replies have none. A part is a fenced JSON block that holds content and never styling, so
    every part looks like the app. All have the same frame: the conclusion as title, one
    surface, and a line that answers what the user points at. They stand still until touched.
    a. `difference`: one thing before and after under a divider, as two pictures or as two
       amounts to the same scale. The pictures are files the message names, served as other
       media are, and are not repeated under the message.
    b. `steps`: two to seven things in order. The words of every step have their place from the
       start, so the thread does not move.
    c. `choice`: two to four options that answer the same questions. Picking one writes its name
       in the message field and sends nothing. `ask_user` remains for an answer the agent needs
       to continue.
    d. One gesture for all: drag anywhere on the surface, or use the arrow keys. The finger sets
       a target and a spring draws each frame, moving transforms and opacity alone. A finger
       that scrolls the thread moves nothing in the part. Reduced motion jumps instead.
    A block that does not hold together shows as code with the reason.
102. `ask_user` takes one question or up to four in `questions`. Several make one card, shown one at
    a time, in the thread, in its project's chat and for a worker, whose name it carries. One answer
    returns them all, each under its question. The user can go back, write an answer, leave the rest
    to the agent's recommendations, or answer later. A question put off never blocks the message
    field. The agent is told not to guess and to finish only what does not depend on the answer.
103. The message field takes dictation, in threads, projects and new threads, when
    `dictation.enabled` is on, as it is by default. The first use asks for Swedish or English
    unless `dictation.language` is set, and explains how to change it in Settings. TinyASR runs
    locally. `dictation.swedish` chooses what writes Swedish: TinyASR, KB-Whisper small, which
    Squad downloads and which rewrites each phrase TinyASR has shown, or KB-Whisper
    large on an Nvidia graphics card. Large is Referat's engine and model in the folder Referat uses.
    Either app installs them for both, and TinyASR writes Swedish until all of it is there. Words on screen stay if the microphone or engine is lost. It can use names and
    corrections saved for the active project. Words appear at the caret as the user talks, with
    unfinished words in italics. The user can type meanwhile and a change to unfinished words wins
    over the rest of them. Sending waits for the last words, except at a second press or after a
    failure. The microphone has only one listener at a time. Hands-free retains its own engine.

## Later phases (outline)

- Phase 1, one thread: specified above.
- Phase 2, workers: specified above.
- Phase 3, settings: specified above.
- Phase 4, parallel threads: specified above.

## Open

- Whether Basis is developed further as its own project. Until then the Basis tools are optional.
