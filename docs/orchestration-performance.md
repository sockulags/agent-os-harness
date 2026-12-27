# Thread orchestration and regression limits

The Windows job compares Harness with [T3 Code 7e935590](https://github.com/pingdotgg/t3code/tree/7e935590a054924f9ce4268e4defa0440c9135b8). The fixed [reference samples](../.agent-os/verify/thread-reference.json) are observations from that revision. Running the check writes only the Harness report. It never updates the limits.

All 20 series require complete, valid samples. For 19 series, exceeding either the effective median or p95 limit fails the job. The three concurrent starts (`parallel`) are temporarily advisory. The report still shows both timings and marks overruns as `over` with `blocking: false`. Single and prepared checkouts remain blocking. The tenfold goal requires both percentiles to be at most one tenth of the reference. Timings are in milliseconds. Heap size is in MiB. Comparisons use unrounded summary values. Each series discards three warmups and keeps twenty observations. The median averages observations ten and eleven in sorted order. The nineteenth gives p95.

Some hosted Windows runners stall a plain `git worktree add` by roughly 550–650 ms on a share of calls, with or without parallel checkout workers or fsync. On those hosts Git alone exceeds the T3 Code p95 ([#159](https://github.com/sockulags/agent-os-harness/issues/159)). The single `workspace` timing therefore also measures that Git floor on the same runner. Each timed start is paired with the same detached `git worktree add` without Harness, using the same checkout worker setting. The two alternate going first, ten measured starts each, so a stall on every second checkout cannot fall consistently on one side. The limit for each percentile is the higher of the T3 Code reference and a limit from the Git samples plus `gitFloorMarginMs` (150 ms) from the reference file. Stalls split the samples into two groups. When close to half of them stall, chance decides which group the median lands in. The median limit therefore uses Git's samples four ranks above its own median, and the p95 limit uses Git's slowest sample. In 40 earlier CI runs this removed the two overruns, both on a commit that changed only version numbers. With 300 ms added to every start in those runs, 39 of 40 still fail. A single very slow Git sample raises the p95 limit for that run. The report includes the floor samples, the effective limits and both results. `referenceOutcome` always compares the observed wait with the fixed T3 Code reference. `outcome` determines the job result using the effective limits. If only the fixed limit was exceeded, the job prints a warning. A tenfold result always requires beating the original reference by that factor. Prepared and browser flows keep fixed limits.

## What changed

| Flow | T3 Code | Harness |
|---|---|---|
| Start | A local draft receives a prompt before asynchronous setup. Command receipts identify duplicate launches. | The pending composer accepts text during setup. A slot reserves capacity and the folder while Git and session creation run outside the admission lock. |
| Switch | The shell and thread projections have separate subscriptions. Running local threads stay subscribed across visits. | A single notification invalidates the appropriate list rows and the selected view. The Rust cache keeps sorting, pinning and folding authoritative. An explicit refresh or a failed lookup rebuilds the list. |
| Long conversation | The client maintains incremental timeline entries and supports paginated projections. | The first render mounts recent entries. The top sentinel loads earlier pages. Search expands the history. Unanswered questions and unseen updates extend the initial page. Rust still reads the ledger. Ordinary updates send changed transcript ranges and complete metadata. |
| Send, stop, resume | The command layer dispatches messages and interruptions. A stop has its own pending state. | Follow-ups use the current thread. Stop disables immediately and pauses the thread and its workers. Continue resumes an interrupted conversation. |
| Three starts | Separate preparations can run concurrently. A workspace hold precedes background work. | Admission reserves slots before releasing the lock. Other starts see those folders. Concurrent checkouts share the available cores when each share supports parallel checkout. Otherwise Git keeps its automatic setting. Dropping the reservation releases capacity on errors. |

Harness keeps the original checkout for a free folder. A parallel copy is detached at HEAD. T3 Code creates branches in the measured case. Its optional fast checkout cache defaults to off in this revision. The original workspace and parallel checks start cold. A Harness builder also copies dirty files and creates a snapshot. The parallel scenario covers three conversation workspaces, not three complete builder tasks.

## Initial checkout and the first prompt

A new detached copy already has a Git checkout at adoption. For a root without a post-checkout hook, admission records the actual detached commit and the expected clean baseline. The first turn still takes the full snapshot of tracked and untracked changes before contacting the provider. A missing or unreadable checkout stops the prompt. The benchmark ends at adoption and does not include that first-turn snapshot. A subfolder, an attached branch or a configured post-checkout hook keeps the full opening snapshot. Reusing an earlier prepared copy still requires validation at send.

## Windows checkout concurrency

On Windows the default is 12 Git checkout workers per isolated copy. An explicit `threads.checkoutWorkers` value still wins. Set it to zero for automatic sharing. The default on other systems remains zero.

A local experiment limited Git to four logical processors on the Windows fixture. Each row used three trials of a single checkout and three trials of three concurrent checkouts. The medians below include Git checkout and status, in milliseconds. Concurrent times end when the slowest checkout has completed its status check.

| Workers per checkout | Single | Three concurrent |
| ---: | ---: | ---: |
| 4 | 641 | 969 |
| 8 | 516 | 937 |
| 12 | 469 | 844 |
| 16 | 469 | 859 |

Twelve gave the lowest concurrent median and tied for the lowest single median on that machine. Storage, processor availability and other work can change these results. The full comparison still measures admission through adoption.

### Optional worker count for simultaneous starts

Set `threads.concurrentCheckoutWorkers` in global Harness settings to tune overlapping starts independently. For example, on a small Windows machine try the following inside the existing settings object.

```json
{
  "threads": {
    "checkoutWorkers": 12,
    "concurrentCheckoutWorkers": 1
  }
}
```

This keeps the single checkout fast path. When two or more folder reservations are pending, each new isolated checkout uses the override. One worker lets different Git worktrees progress concurrently while Git writes files sequentially within each new checkout. Zero applies the existing automatic sharing rule. On Windows, omitting the new key selects one worker on overlapping starts when the standard worker count is in use. Explicit concurrent settings, including zero, take precedence. Set both worker counts to 12 to retain the old Windows default for overlaps. Project-local `checkoutWorkers` still takes precedence during the settings merge. Active conversations alone do not trigger this mode. Read the number of reservations after Git resolves the source checkout. This counts starts arriving during discovery without a timer or a new barrier. An already running Git process keeps its worker count. This setting does not change agent or thread limits.

On one four-core Windows Server 2022 runner, [20 measured trials per configuration](https://github.com/sockulags/agent-os-harness/actions/runs/50666035701) put the median for three simultaneous Git checkouts at 636 ms with twelve workers per checkout and 562 ms with one. Median host CPU time fell from 2.19 to 1.63 seconds. Other processes on the host contribute to that counter. A single checkout slowed from 280 ms to 455 ms.

A [separate test of the original Harness binary](https://github.com/sockulags/agent-os-harness/actions/runs/50666530836) disabled parallel file writes for every checkout via Git's parallelism threshold. It alternated the default, serial, serial and default configurations. Across 40 measured observations per configuration the median for three starts fell from 1,203 to 1,023 ms. One start rose from 408 to 602 ms. These two experiments motivate the optional override. They do not measure its effect when only some starts overlap. Results vary with CPU, disk, host stalls and project size.

Use the same pinned fixture, environment and test executable described below to compare the ignored test `concurrent_worker_latency` with `isolated_thread_latency`. The two run the same single and triple starts. The former opts into one worker for overlapping starts. Normal CI continues to use the default settings and regression limits.

### Git for Windows startup

The standard Git for Windows installation can put its launcher in either bin or cmd and its runtime in ucrt64 or mingw64. Harness recognizes both layouts for new worktree creation, its initial path and baseline probes, and prepared validation. It sets HOME, MSYSTEM and PATH for the selected runtime. A custom executable, ambiguous installation or GIT_EXEC_PATH keeps the regular launcher. Set HARNESS_GIT_LAUNCHER=1 to force the regular launcher. Git still creates and populates the worktree and runs checkout hooks. No live files, Git indices or worktrees are shared.

A [Windows Server 2022 experiment](https://github.com/sockulags/agent-os-harness/actions/runs/50690851020) timed ten groups of three Git worktrees per strategy. The previous launcher with twelve workers per checkout took 844 ms at the median. Direct invocation with one worker per checkout took 688 ms. These timings exclude the rest of the Harness admission path. The full benchmark continues to use the unmodified workspace fixture and limits.

The [first paired experiment](https://github.com/sockulags/agent-os-harness/actions/runs/50692319665) timed the full Harness preparation before moving the worker decision. On one host the median for three starts fell from 1,683 to 1,641 ms. On another host it rose from 992 to 1,075 ms. Neither showed a p95 improvement. Do not extrapolate the Git-only result to end-to-end startup.

## Optional preparation while composing

Set `threads.prepareCheckout` to `true` in global Harness settings to prepare one detached copy while composing. It defaults to false. Selecting or restoring a busy Git project can run checkout hooks and filters before sending and uses disk space. Enable it only for trusted projects. Project settings alone cannot enable it.

The optimization applies to a repository root with its own Git directory when another thread holds that same folder. Linked worktrees and subfolders keep their normal path. No provider starts in advance. A send during preparation waits for the current job without holding the admission lock. Normal parallel limits still apply.

On send, Harness checks the common Git directory, both commits, the detached branch, status including ignored files, index flags and provider policy. It reloads session settings and the work skill before registering the session. A stale copy falls back to ordinary startup. A new selection or leaving the composer retires the unused copy. Cleanup keeps copies that may contain work. Git hooks, failed preparation or an abrupt exit may leave a worktree under the Harness home. Use `git worktree list` in the source repository to inspect them.

The additional `prepared` result measures send through adoption with a ready copy. It uses the same fixed T3 Code workspace limit. The benchmark checks the adopted path and reports time before send and combined time separately. The user benefits only to the extent that typing overlaps preparation. This comparison does not imply less total Git work.

On the Windows fixture, profiling the earlier 267 ms start attributed about 203 ms to status and 53 ms to compiling confirmation patterns. Git can reread file contents when the checkout and index share a timestamp second. During preparation Harness lets Git refresh its own index after that second. Sending or changing projects interrupts the optional wait. A Git operation already in progress can still take time. Harness never changes timestamps or reuses a previous status result.

For validation on a standard Git for Windows installation, Harness can launch the installed Git binary directly when its configuration and origins match the launcher. Other installations use the normal command. Only the last set of compiled confirmation patterns can be reused, with exact text and order. The current trust and gate decisions are always evaluated anew.

## Reproduce

Use a full Git checkout containing the pinned fixture commit, stable Rust, the desktop dependencies and Playwright 1.64.1 with the Chromium headless shell installed. The windows-latest job hands its desktop test executable to a separate windows-2022 runner in the same workflow. Browser flows run in parallel on a second windows-2022 runner. The timing job imports its samples from the same workflow run and checks all flows together. Both runners log the CPU. The native job also logs the volume. Hosted hardware can still vary. The comparison uses that executable for both ignored tests, with the same filters and flags as the local Cargo command. The new runner uses its checkout volume for all temporary projects. This separates timing from compilation and cache writes. The report includes operating system, available parallelism and tooling versions. For local measurements set `PLAYWRIGHT_ROOT` to the directory containing its node_modules folder. Run from the repository root.

```powershell
pnpm --dir apps/desktop build
node --test .agent-os/verify/thread-limits.test.mjs
node .agent-os/verify/thread-performance.mjs
```

The report is `target/thread-performance.json`. The Windows job uploads it even when a limit fails. A local checkout with competing builds or a different disk can give different times. Record the workload and retain failed runs. Make a change to the reference a separate explicit decision.

## Measurement boundaries

The original [thread study](thread-latency.md) supplies the launch and single workspace observations. Additional browser measurements used T3 Code's ChatView browser fixture, a fake environment and Chromium 156. Harness uses its Vite preview with simulated IPC. The browser scripts run in development mode. The test does not log in to any provider.

* Launch runs from Enter to the submitted prompt in the DOM and then to the next animation frame callback. The first launch stays pending while a follow-up is typed. An animation callback precedes paint.
* Switches alternate between one and 200 turns. Each turn contains a user line and a Markdown response. Timing starts at navigation and ends when the last answer appears in the DOM and at the following animation frame callback. The larger scenario adds 300 idle conversations. Typing measures a keydown to the next frame in the long thread. Display refresh rate limits these observations.
* Send and resume end at the simulated command boundary. T3 Code records the fake environment's dispatch. Harness records the preview API invocation. An empty Enter resumes in T3 Code while Harness uses Continue. Stop ends at the pending UI indication in both apps. The fake T3 Code stop did not confirm delivery. Submillisecond command observations are subject to clock resolution. None of these measure a provider's response or cancellation.
* Task duration is the change in Chromium's main thread TaskDuration counter over one long and short switch cycle including typing. Heap is JSHeapUsedSize after the cycle. Both include test infrastructure and exclude native Rust, provider processes and the T3 Code server. The smaller scenario is used for these counters.
* Rust uses a temporary clone of the same 495 file repository and the existing fake provider. It records admission through adoption. T3 Code uses the launch service fixture through the starting projection with a worktree path. Three concurrent launches must produce three different paths. The endpoint excludes application transport and the first model response.

The checks cover the listed intervals. They cannot establish a tenfold speedup for the complete desktop session. Native window paint, actual agent work, remote sessions, application restarts, cleanup after crashes, dirty builder snapshots and very large repositories require separate measurements.

## Transcript transfer

The desktop still reads the ledger and constructs the authoritative view, including
the lists of available media. Only the transfer to the viewer is incremental. A viewer
keeps one prior conversation. The host keeps one copy of each of the four threads read
last, up to 32 MiB of serialized items in total, and always the latest. Each copy
remembers what its last 512 revisions still share with it, so the desktop window and
paired phones can read the same or different threads, and a viewer that fell behind or
lost a reply continues from its own base. The caller supplies its revision, and the
host returns complete metadata plus the changed range of each transcript. The
range can replace an old card or folded turn, truncate history or append new text.
Switching ID or presenting a revision the host no longer knows returns the full view.
The webview rejects invalid ranges and retries once without a base. The cache is never a recovery log.

Run `cargo test --locked -p harness-core --test history_updates -- --nocapture`.
Set `HARNESS_HISTORY_TIMINGS=1` for 3 warmups and 20 comparisons of loading the
same ledger and serializing either a full view or an update. This excludes Tauri
transport, authorization of media, provider work and rendering. The default test
asserts a size bound and reconstruction after a missed revision without timing CI.

## Thread list transfer

The host gives every row the revision at which it last differed, by comparing the
whole sorted list with the one before. A page names the run of the app and the
revision it holds, and gets the rows and removals after that, each row with its
place in the finished list. The host keeps no state per viewer, so a lost answer or
a second viewer cannot leave a gap. A restart changes the run, which gives the
whole list. The page checks the base and the number of rows, and otherwise reads
everything once more. The first read, a reconnect, a failed read and a refresh
after an action always send the whole list. A page from an earlier release sends no
version and gets plain rows. A page that gets plain rows does not name a version.

## Local transfer measurement, 2026-12-16

A Linux development build of 0.8.1 (`c79f79b`) and the U149 desktop
(`75d1697`) ran with their built frontends and real Tauri IPC in Debian 13,
WebKitGTK 2.54.3, Xvfb, Rust 1.100.1, four virtual CPU cores. The scripted
agent was local. These observations are separate from the Windows reference.

The application read a temporary ledger of 1 KiB replies. The richer fixture
also had a 512 byte tool result and a 1 KiB worker reply per turn. A new small
agent message was appended before each read. A WebDriver script invoked
`thread_view` from the webview with the last returned revision and timed the
promise through resolution. Size is the median UTF-8 length of the resulting
JSON re-encoded in the webview, excluding transport framing. Each series has
three warmups and twenty measured reads. Times are median / p95 in milliseconds.

| Rounds | Tool and worker | 0.8.1 ms | U149 ms | 0.8.1 bytes, rounded | U149 bytes |
| ---: | --- | ---: | ---: | ---: | ---: |
| 20 | No | 3 / 4 | 2 / 3 | 27,186 | 1,130 |
| 200 | No | 13 / 14 | 5 / 7 | 254,684 | 1,131 |
| 2,000 | No | 128 / 193 | 39 / 44 | 2,513,122 | 1,132 |
| 20 | Yes | 5 / 6 | 2 / 3 | 63,890 | 1,508 |
| 200 | Yes | 33 / 67 | 9 / 43 | 618,729 | 1,512 |
| 2,000 | Yes | 296.5 / 375 | 82.5 / 110 | 6,152,368 | 1,514 |

An earlier run had a higher p95 for the 20-round plain case (7 ms).
Transcripts can still require a large replacement when an old range changes,
or a full transfer when the active conversation changes. Projection in Rust
still scales with history size. A single cached copy costs additional memory.

A separate run opened the rich 2,000-round fixture in the UI with the worker
finished. The time from clicking Send to the first animation frame callback
after the new echo appeared in the DOM was **503 / 595 ms** on 0.8.1 and
**283.5 / 321 ms** on U149. This includes the local adapter and excludes physical
display latency. It does not predict remote model latency. After 23 sends the
desktop process had used 22.38 vs 12.91 CPU seconds and had 303 vs 300 MiB
resident. The WebKit content process used 12.75 vs 9.02 CPU seconds and had
294 vs 212 MiB resident. These are endpoint samples from /proc, including
startup. Shared pages can be counted in both processes. The fake adapter
was about 3 MiB in both samples.

### Reference check

The Linux rerun at `75d1697` exceeded the pinned typing p95 (18.9 ms vs
16.2 ms). All other flows in that run were within their limits. Its cold
checkout p95 was 731.5 ms. Two earlier runs exceeded the cold checkout p95
(901.9 and 902.9 ms vs 824.0 ms). One also exceeded the many-thread long
conversation DOM p95 (89.6 ms vs 88.5 ms). A separate Git Trace2 comparison
measured a candidate cold checkout p95 of 850.5 ms with a p95 of 830.4 ms
inside Git worktree creation. Local results are variable. The timing gate
remains open. Run the existing Windows job without changing its limits.

### Simultaneous source discovery

When two starts are already probing the same canonical directory, they share
the in-flight Git top-level query. The entry disappears before publishing the
result, including on Git failure. Different directories proceed independently.
This can remove two Git processes from a burst of three. Each reservation still
checks its own occupied paths and project policy, creates its own detached
worktree with Git, and validates its own baseline. No file contents or revision
selection are cached.

A [Git Trace2 run](https://github.com/sockulags/agent-os-harness/actions/runs/50697731962)
on the previous build traced 184 root/baseline probes across 92 actual starts.
The largest pauses occurred inside Git's unpack_trees operation. A separate
[sustained Git-only trial](https://github.com/sockulags/agent-os-harness/actions/runs/50698009350)
did not show a consistent advantage for more workers. These diagnostics do not
establish end-to-end latency. Retain the single-start control, the original
fixture and both parallel-start targets.

### Direct admission at an occupied root

An exact match with the first occupied path already proves a new thread needs
an isolated copy. For an ordinary non-bare repository root, Harness can ask Git
to create that worktree directly. It limits discovery to the selected folder
for this command so a missing repository cannot redirect the copy into its
parent. A subfolder, linked checkout, include, custom work tree or repository
environment override keeps the discovery path. The checkout command and its
hooks still run, and the fresh detached baseline is still checked with Git.

This removes one serial process launch per qualifying group. It leaves the
full workspace in place. In the [storage experiment](https://github.com/sockulags/agent-os-harness/actions/runs/50700027347)
each copy contained 495 files totalling 82,156,080 bytes. Three plain file
copies alone took 828 and 1,074 ms at the median on the two NTFS hosts. Neither
host supported extent cloning. Those copies were diagnostic controls only.
Every measured Harness workspace must keep its own files and Git index.

### Repeated starts in a busy project

Admission tries the ID of the most recent exact held folder before scanning
other sessions. It reloads metadata and checks the current row, queue and
active controls. A stale hint, changed project or released thread falls back
to a scan. Only the ID and folder are retained. No absence, permission, HEAD
or successful checkout is cached. The scan prefers exact matches before
loading potentially unrelated ledgers. Nested and overlapping workspaces
still participate when there is no exact match.

An unknown, disabled or unready provider can fail before a cold checkout.
A project policy refusal can also stop work before the providers sidecar and
Git worktree are written. Fresh project settings and probe checks still apply
at session creation. Rejected starts use no extra checkout in these cases.
They are excluded from the latency comparison, which uses successful starts.

The [previous paired test](https://github.com/sockulags/agent-os-harness/actions/runs/50702590372)
found median times of 1,309 and 1,695 ms for three cold starts on the two
Windows hosts. [Volume counters](https://github.com/sockulags/agent-os-harness/actions/runs/50703164173)
showed slower starts as sustained writes increased. An [early writeback
experiment](https://github.com/sockulags/agent-os-harness/actions/runs/50703399036)
left a background backlog of 2.7 to 5 seconds and had mixed latency results.
Harness does not run that extra writer. The original reference, fixture,
single-start controls and full independent files stay in place.

### Project settings during concurrent starts

Every admission still reads the local file and checks inherited provider limits. An absent file or an empty JSON object now uses a validated copy of the typed settings, avoiding serialization of the full configuration twice per isolated start. Invalid JSON, invalid routes and restricted provider sidecars keep their previous behavior. The path keeps no cached file contents or authorization decisions.

When the desktop needs an isolated checkout it also checks the current effective confirmation expressions before asking Git to create it. A broken expression previously failed after the files and thread metadata were written. Valid project overrides of global patterns work as before. Session creation still reloads settings after Git returns and verifies the actual checkout. The early check protects rejected starts. It cannot remove the cost of writing 235 MiB for three successful copies of the reference fixture.

On Windows Server 2022 the [previous main run](https://github.com/sockulags/agent-os-harness/actions/runs/50706097394) recorded 1038.55 ms median and 1293.35 ms p95 for three starts. Both exceed the fixed targets. Use the raw thread-performance artifact to check both percentiles separately from CI status.

### Queued builders in clean projects

At delegation Harness checks Git status, including untracked files, without writing the index. For clean input it records the exact commit and waits for a worker slot before creating the detached worktree. A builder cancelled while waiting leaves no checkout. A missing commit fails the job. For small local changes the queue retains a binary Git patch against the same commit and copies the bytes and permissions of regular untracked files. The builder restores this input in the new worktree, even if HEAD or local files changed while it waited.

The worker slot covers checkout. Git runs outside the worker table lock. After checkout Harness verifies the detached commit, reloads policy and checks cancellation before starting a provider. Stopping during Git can still leave a registered worktree. This mechanism limits concurrent checkout work and saves writes for cancelled builders. It does not accelerate the separate desktop benchmark of three successful cold thread starts.

[Main before this change](https://github.com/sockulags/agent-os-harness/actions/runs/50709683723) recorded 1007.86 ms median and 1274.62 ms p95 for those three starts, above the reference of 987.83 and 1218.57 ms respectively.

### Limits for queued local changes

The status probe accepts up to 128 KiB. Each delayed input uses a budget of 512 KiB for patch bytes and new files, up to 128 untracked names. A process-wide 16 MiB reservation covers these payloads, including pending captures. This excludes Git process memory, temporary status output and bookkeeping. Larger changes, conflicts, unsupported inputs and insufficient reservations use the original immediate checkout. A queued input uses no stash and does not write the captured bytes to the source object store. Its contents live in the Harness process until checkout or cancellation. Git filters can run while capturing changes.

Measure cancellation separately from successful checkout. [Before this extension](https://github.com/sockulags/agent-os-harness/actions/runs/50713983832), three successful cold starts took 990.19 ms median and 1419.74 ms p95 on Windows Server. The fixed limits remain 987.83 and 1218.57 ms. The queue optimization applies to delegated builders. A successful cold desktop start still needs all its files.

### Place isolated thread checkouts on an existing local volume

Set `HARNESS_THREAD_HOME` in the process that launches Harness. Choose an existing private absolute directory outside your repositories. For example, if you already use a suitable Windows volume at R, run these commands in the unpacked desktop directory.

```powershell
$folder = New-Item -ItemType Directory -Path 'R:\Private\Harness' -Force
$env:HARNESS_THREAD_HOME = $folder.FullName
.\harness-desktop.exe
```

The directory must remain available as long as a thread uses it. A missing or relative path rejects new parallel copies. A redirected thread-worktrees child is refused. Keep this folder private because it contains your source and provider policy. Quit Harness and clear the variable with `Remove-Item Env:HARNESS_THREAD_HOME` to use your normal profile for new checkouts. Existing threads retain their recorded paths. Never delete a worktree until you have saved all changes.

The option affects new detached thread checkouts and prepared drafts under thread-worktrees. It preserves normal Git checkout, hooks, provider checks and the existing cleanup rules. It leaves session metadata, the original project, already running threads, and delegated builder storage in place. An empty value selects the existing default. Harness creates no volumes and changes no system settings.

[Storage study](https://github.com/sockulags/agent-os-harness/actions/runs/50720863012) used the same Harness build, 495 files, three warmups and 20 measured starts per series on each host. It moved the entire temporary test directory, including the source clone. It used fresh scratch ReFS volumes on local virtual disk files. The following values in milliseconds describe the complete previous benchmark and cannot predict the effect of moving only the new thread directories.

| Windows Server | First | Format | One median | One p95 | Three median | Three p95 |
|---|---|---|---:|---:|---:|---:|
| 2022 | ntfs | ntfs | 374.14 | 609.49 | 1082.28 | 1272.51 |
| 2022 | ntfs | refs | 441.18 | 485.92 | 919.15 | 1066.59 |
| 2022 | refs | refs | 331.20 | 359.68 | 647.87 | 916.42 |
| 2022 | refs | ntfs | 301.85 | 953.24 | 1220.82 | 2640.10 |
| 2025 | ntfs | ntfs | 476.77 | 1608.61 | 978.71 | 4319.83 |
| 2025 | ntfs | refs | 533.34 | 744.68 | 1417.97 | 4027.66 |
| 2025 | refs | refs | 472.45 | 685.38 | 961.05 | 1226.92 |
| 2025 | refs | ntfs | 434.17 | 475.29 | 838.81 | 1311.67 |

Only the two Server 2022 ReFS series met both fixed parallel limits of 987.83 and 1218.57 ms. Some single starts slowed down. Check your machine before opting in. The standard CI benchmark continues to use the normal temporary directory. A [separate block copying experiment](https://github.com/sockulags/agent-os-harness/actions/runs/50720347122) saved disk space but took about three times as long on the same volume. Harness continues to ask Git to populate each full detached worktree.

### Starting a builder with an isolated Git index

A queued builder adds a detached Git worktree at its pinned commit and restores any captured edits. The baseline then stages the files, makes the same private commit and resolves its actual ID. On a standard Git for Windows installation those last three commands now use the same direct executable selection as the queued checkout. This avoids launching an extra Windows wrapper for each command. A nonstandard launcher, ambiguous installation or `HARNESS_GIT_LAUNCHER` override keeps the usual Git command. No provider or project policy is cached. Both the queued and immediate paths still run Git in the builder's copy. A failing commit hook fails the snapshot.

Run `cargo test -p harness-core worktree::tests::snapshot` to check a custom hooks directory, an untracked file, the original commit, the detached parent and the hook refusal. This change concerns delegated builders. The cold desktop thread benchmark creates no builder snapshots and still has the same independent limits.

In a [separate control](https://github.com/sockulags/agent-os-harness/actions/runs/50724387367), moving the full benchmark to a fresh scratch NTFS volume did not reproduce the earlier ReFS result. The two Server 2022 parallel p95 values on fresh NTFS were 2408.66 and 2392.80 ms. Both Server 2025 runs also exceeded 1218.57 ms. These are isolated temporary disks on CI hosts. Keep the default location unless you have measured your hardware.

### Concurrent sends while a draft checkout is being prepared

When draft preparation is enabled, only one start can consume that detached checkout. The first matching start claims it while Git is working. Concurrent starts proceed to independent checkout without waiting for the same draft. Cancelling the claim before handoff makes the draft available again. Navigation invalidates the claim even if the user returns to the same path. The normal provider, confirmation, index and worktree checks still apply.

The draft tests exercise overlapping claims and cancellation without timers. The cold benchmark disables draft preparation. Keep that result separate from the benefit of removing an unnecessary wait.

[Cold launches with 92 retained checkouts](https://github.com/sockulags/agent-os-harness/actions/runs/50730366055) used the previous #203 main build, the original 495-file fixture and the standard single-start control. Each project, profile and set of copies was on the same volume. On two Windows Server 2022 runners a temporary 64 KiB ReFS volume gave three-start median/p95 values of 491.58/550.26 and 851.63/957.81 ms. NTFS on the same hosts gave 1324.92/1976.76 and 1047.55/1326.33 ms. Both ReFS single-start medians increased, from 252.92 to 270.25 and from 392.04 to 450.52 ms. Both Server 2025 hosts still exceeded the parallel p95 target. [Moving only the copies to the user profile drive](https://github.com/sockulags/agent-os-harness/actions/runs/50729844815) increased the parallel median on all four hosts. Storage choice remains opt-in. These measurements cannot establish an effect of allocation unit size alone.

### Sending during Git checkout

In a [paired test of #203 and #204](https://github.com/sockulags/agent-os-harness/actions/runs/50733830096), three threads requested one draft while it was still being prepared. One used the draft and the others received their own detached Git checkouts. Both Windows Server 2022 hosts ran both versions twice in opposite order. Each series included three warmups and twenty measured triples. The timer included the draft request. Median times by host went from 2,062 to 1,721 ms and from 2,340 to 1,673 ms. These times include preparation and differ from the default cold test. [On main after #204](https://github.com/sockulags/agent-os-harness/actions/runs/50733419412), the cold median and p95 were 1,684 and 2,496 ms for three starts. Both exceed the original targets.

The desktop now checks for a pending send or folder change immediately after Git has written a draft. If a request is already pending it skips the optional comparison of Git launchers and the index refresh delay. All subsequent validation uses the ordinary launcher in this case. The source, HEAD, detached state, complete index, working files and provider limits are still checked before handoff. A dirty copy remains on disk. Speculative checkout requires a valid fresh settings read at preparation and at handoff.

Ordinary reservations read the current parallel limit without copying the entire provider list and capability matrix under the admission lock. Malformed settings keep the most recent valid limit. Starts still recheck provider readiness and project settings after Git completes.

### An optional local clone for repeated parallel work

If several agents repeatedly check out a trusted project with large binary files, you can prepare a separate clone. This uses more disk space to reduce the CPU work Git does each time it writes a checkout. Keep the usual setup for occasional work. The standard launcher never repacks your project.

Run this once from the Harness source directory with Node 24 and Git 2.40 or newer. Choose an existing private parent directory and a new destination outside the source. Use a local, clean and complete project whose hooks and filters you trust.

```powershell
node scripts/prepare-parallel-clone.mjs C:\Code\Project R:\Agents\Project
```

Review the reported revision, setup time and object sizes. Open the new folder in Harness only after the command succeeds. The new clone takes its committed files and history from your source at that moment. Its origin points to the local source. Fetch changes explicitly and transfer finished work through Git. Source edits do not propagate automatically. The clone has independent Git objects, files and indices. Harness still creates each isolated checkout through Git, runs the normal provider and policy checks and gives every concurrent thread a separate worktree.

The script checks the source before and after cloning, refuses ignored project settings and verifies tracked `.harness/settings.json` byte for byte. As with a normal clone, repository-local Git configuration, ignored files, uncommitted work and local hooks are outside the committed project. Review these requirements and the available providers in the new location before use. Projects with submodules, shallow history, linked Git directories, alternate stores or sparse checkouts need the usual setup. The helper checks an upper bound of 100,000 objects and 512 MiB of stored or expanded Git objects. Generated filter output and future worktrees require additional disk space. A failure leaves any new directory intact for inspection.

The default preparation examines the committed tree once and writes a separate pack for its distinct blobs of at least 64 KiB. Git can then check out these large objects without inflating compressed contents or following delta chains. The other pack retains normal compression. Older images that only occur in history stay available through Git. A project with no matching blobs skips the repack. The JSON field `checkout` reports how many unique objects qualified and their total uncompressed bytes.

Use the optional final argument `--full` to request the previous behavior of storing all objects without deltas at compression level zero. This can increase the disk footprint considerably for long histories. Both methods use Git in the new private directory. If a local clone inherits an existing commit graph, preparation refreshes it after repacking, as some remote-only commits may no longer be retained. Later Git maintenance may change the encoding again. Byte counts use Git object sizes on disk, excluding checked-out files and filesystem overhead.

The original project, user configuration, working files and existing threads remain unchanged. Neither method shares live files or pre-creates the measured thread copies. Storage preparation is a separate one-time cost. The ordinary CI benchmark still starts at an unmodified clone and keeps every timing limit. The two [Windows Git traces](https://github.com/sockulags/agent-os-harness/actions/runs/50771234738) include command timings during checkout, including slow tails in both writing the tree and reading the new detached HEAD. Tracing adds overhead and its times are diagnostic only.

[NTFS observations](https://github.com/sockulags/agent-os-harness/actions/runs/50738109785) and [ReFS observations](https://github.com/sockulags/agent-os-harness/actions/runs/50738597282) first tested the full repack setting directly on disposable copies. Each host ran 20 single and 20 triple starts per encoding after three warmups. The two Server 2022 NTFS hosts reduced their three-start median from 1,031 and 1,004 ms to 488 and 486 ms. Both p95 values still exceeded 1,218.57 ms. On Server 2022 with ReFS, both orders met both limits even before repacking. On Server 2025, both filesystems had p95 overruns. The Git object store with metadata grew from about 85 to 144 MB for this image-heavy fixture. Repacking took 1.26 to 1.88 seconds in addition to cloning. No file system changes are made by the script.

Run `node --test scripts/prepare-parallel-clone.test.mjs` to exercise settings, refusal paths and independent edits.

### Settings and confirmation patterns during a burst

Every desktop settings refresh still reads the global file. A desktop profile keeps one successful parse of at most 64 KiB of input and can use it again only when the bytes match. Rewriting a provider restriction with the same length and timestamp still takes effect. A missing file loads defaults. Unreadable and malformed files still follow the existing last-good rules for ordinary starts and reject speculative work. Project settings and restrictions inherited by worktrees are evaluated separately on every admission.

Simultaneous requests for the same ordered confirmation patterns can share the first compilation and the immutable result. A different list can compile independently. Trust, command decisions and provider selection are never cached. The checkout, hook checks and first-turn snapshot are unchanged.

To isolate repeated settings reads, run `cargo test -p harness-core --lib measure_settings_reload -- --ignored --nocapture`. Each pair measures 90 reads of the same serialized settings, validates each result and alternates the order. The final column is elapsed nanoseconds for that batch. Discard three warmups and retain all twenty measured pairs. The separate end-to-end check above still determines startup performance.

Two storage experiments with the #206 desktop build kept 92 independent worktrees per series. A [scratch 64 KiB NTFS volume](https://github.com/sockulags/agent-os-harness/actions/runs/50744861507) increased the three-start p95 on all four Windows hosts. [Streaming blobs from 256 KiB](https://github.com/sockulags/agent-os-harness/actions/runs/50745449874) reduced peak committed memory by about 6–8 MiB but increased every parallel median. Neither experiment changed installation defaults.

### Navigating away during draft preparation

With `threads.prepareCheckout` enabled, a folder change can make a pending copy unnecessary. The worker checks the active request after retiring the previous draft and again after Git identifies the source. A superseded request at either point skips creating a worktree. Returning to the same folder creates a new request. Sending while the same request is still current keeps the preparation and all checks at admission. Navigation once Git checkout has started still waits for the normal checked cleanup. This saves writes during navigation and does not change the cold three-start benchmark.

In a [diagnostic run of the #207 test executable](https://github.com/sockulags/agent-os-harness/actions/runs/50748136524) on three Windows Server 2022 hosts, 29 of 60 three-start observations exceeded 1218.567 ms. A separate process read Windows Job Object counters and host disk statistics at each completion. The median write volume was 235.21 MiB per group of three on both sides of the threshold, with 1.64 CPU seconds in each group. The median of the host's average write queue lengths was 0.09 within the threshold and 12.23 above it. These system counters include other processes. The comparison cannot isolate a cause.

An [experimental ReFS copy of only the 94 largest files](https://github.com/sockulags/agent-os-harness/actions/runs/50748540003) reduced disk allocation and slowed down materialization on the three hosts that completed both methods. The fourth failed Git index refresh. [Repeating that case](https://github.com/sockulags/agent-os-harness/actions/runs/50749136809) detected unequal file contents. The desktop continues to use Git for every complete worktree.

### First-turn checks with several dirty worktrees

Admission through adoption and the first turn are separate measurements. On the first turn Harness still reads the current root and commit and runs Git status on each thread's own checkout. It processes the NUL-delimited paths in Git order and reuses a path and a formatting buffer. One metadata read supplies the length and timestamp of a present file. A deleted file still uses the nearest surviving directory for recency. The change avoids retaining the complete status output, a second list of paths and the formatted stamp components together. No result is cached for the next turn.

Run `cargo test --locked -p harness-core run_gate::snapshot::tests` for a comparison with the previous byte format on an unborn branch, a clean commit, ignored plan changes, staged and unstaged edits, untracked files and deletion. The parser rejects truncated records and failed Git commands. Review still collects every path before examining file contents.

The regular checkout benchmark creates clean copies at a busy project root. With no checkout hook it can record the expected clean baseline at admission. That path only needs the full check on the first turn. Keep the cold three-start limit unchanged when assessing changes to the later check.

### Choose storage automatically for projects in different folders

When projects live on different drives, one fixed checkout folder can put every write on the same disk. You can give Harness a list of existing private parent directories in the launch environment. For example, with your projects under `D:\Development` and `R:\Agents`, set this before launching Harness from the same PowerShell session.

```powershell
$env:HARNESS_THREAD_ROOTS = 'D:\Development;R:\Agents'
```

A new parallel thread for `R:\Agents\app` writes its complete checkout under `R:\Agents\thread-worktrees`. A different project under `D:\Development` uses that parent. If several entries contain the Git root, the most specific one wins. The check uses canonical paths and directory components. Projects outside the list still use HARNESS_THREAD_HOME when set, otherwise the usual profile. Setting only HARNESS_THREAD_HOME works as before. These options cover both cold starts and prepared thread copies. Existing threads keep their stored locations.

Use private folders that you control. Other users with access could read code and local provider restrictions. Use the parent of the repository, never the checkout itself, a drive root, a shared directory or a path in Git metadata. List absolute paths separated by a semicolon on Windows or a colon on Unix. A missing or invalid entry prevents placing new copies until you correct it. A redirected thread-worktrees directory is refused. Project settings cannot set the list. To revert for future starts, remove the variable with `Remove-Item Env:HARNESS_THREAD_ROOTS` and relaunch. Leave existing worktrees in place while in use.

The option never moves projects, creates volumes, changes system settings or repacks Git objects. The separate clone helper above remains optional. In [four paired measurements of #209](https://github.com/sockulags/agent-os-harness/actions/runs/50758057465), placing the project, temporary profile and worktrees together on ReFS with 64 KiB clusters met both fixed three-start limits for both clone strategies on three hosts. On the fourth host the p95 exceeded six seconds. [Changing only the checkout location](https://github.com/sockulags/agent-os-harness/actions/runs/50757132643) did not produce that result. Measure your own storage before selecting it. These measurements predate automatic selection. The normal benchmark and all limits remain unchanged.

### Avoid inflating large files twice during setup

The optional local clone helper now asks Git to copy repository metadata and independent objects before checking out the working files. It verifies the commit, prepares and checks the packs and then runs a normal checkout once. This avoids decompressing the original large files both to populate the new folder and to create the fast pack. The returned checkoutMs records this last step, which is included in totalMs. Use only trusted repositories. Git still runs configured filters and checkout hooks. Hooks see a separate checkout of the existing HEAD and can receive a different previous commit from the one reported during a plain clone. The helper checks both working trees and project settings before reporting success. If it fails, inspect the new directory before using it.

This changes the cost of creating an optional project clone. It does not run before a timed send or pre-create any of the isolated agent copies. In tests of the prior desktop on NTFS with [normal](https://github.com/sockulags/agent-os-harness/actions/runs/50780333758) and [prepared](https://github.com/sockulags/agent-os-harness/actions/runs/50781126757) projects, switching Git for Windows core.fscache off increased the ordinary clone's three-start median on all four hosts. The prepared clone showed lower medians with caching off on all four hosts, but worse p95 on three of them. Both cache settings missed the fixed p95 limit in all eight pairs. Harness leaves this user setting alone.

### Several busy projects at once

When another agent already owns the same conventional Git root, Harness can recognize that root at any position in the occupied folder list. It also uses this check for queued follow-ups. Earlier paths still resolve in order. A missing path before the match stops admission, and a missing path after the first overlap is irrelevant. Subfolders, linked worktrees, custom launchers, Git overrides and nonstandard layouts still use normal discovery.

This removes a Git discovery process for the exact busy path. Git still chooses HEAD, runs configured hooks and populates a complete detached worktree for each new agent. The follow-up queue keeps ownership with the original thread. No decision is cached. Run `cargo test --locked -p harness-core worktree::tests::mixed` to check process traces, path errors, isolation and nested folder discovery. The ordinary latency fixture already selected a busy root first for new threads. Measure that path separately from a mixed list.

### Alternating between active projects

Harness remembers one possible thread ID for each of the 32 most recently used occupied project paths. Every lookup reloads its metadata and checks the current path, archive flag, thread status and folder availability. If that ID no longer establishes an exact match, the ordinary search still considers other owners, parents and subdirectories. An empty result is never cached. This hint lives in memory and does not affect provider policy, Git checkout, concurrency limits or isolation.

Run `cargo test -p harness-desktop alternating_project_history -- --ignored --nocapture` for a separate admission measurement. It looks up three occupied folders in order alongside 192 saved conversations. Pairs alternate the previous one-entry capacity and the bounded per-project hints in the same executable. Each line records the pair index, whether the one-entry limit was applied, elapsed milliseconds and the number of history scans. Use the last twenty pairs after three warmups. This measures lookups before checkout. Continue to use the unchanged full startup benchmark above for cold launches.

### Worker capacity in a thread worktree

When a thread in a linked checkout starts a worker, one attempt now uses the same Git origin for project settings and the project slot key. This saves a second Git process on attempts that check the cross-process limit. The global lock and the second read of the global worker limit under that lock remain in place. A waiting worker resolves the origin and reads settings again on every wake. Each selected subfolder keeps its own limit. No result survives to a later attempt.

Run `cargo test -p harness-core workers::capacity` for the shared slot and policy tests. The separate `cargo test -p harness-core --lib worker_origin_latency -- --ignored --nocapture` pairs the same attempt with and without the previous second lookup. Each ORIGIN line records the trial number, whether Git was queried twice, and elapsed nanoseconds through slot acquisition. Discard trials zero through two, then retain twenty pairs in alternating order. The checkout already exists in this measurement. Use the regular thread benchmark above to measure cold starts.

### A commit arrives while a draft is waiting

With global `threads.prepareCheckout` enabled, a send can now advance its own unpublished detached checkout after another agent commits. Git switches to the new commit in that private folder, so unchanged large files can stay in place. The normal cold path still creates an independent worktree for every new conversation. No live thread lends its checkout to another one.

Harness checks the original draft and provider rules before the switch. Only a descendant of the prepared commit is eligible. A checkout hook, a change to tracked .gitattributes files, local edits, hidden index entries, ignored files or a changed provider restriction prevents the switch. Git runs without force and protects ignored files. Before adoption Harness repeats the source, copy, policy, detached HEAD and cleanliness checks. A second source advance or a failed check returns to ordinary admission. Cleanup retains potentially edited work and commits without another reference.

Run `cargo test --locked -p harness-core worktree::tests::prepared` for the acceptance cases. Compare the cost of updating a stale draft separately from the fixed one-start and three-start benchmark. A faster send with a draft does not demonstrate a faster cold start.
