# Thread orchestration and regression limits

The Windows job compares Harness with [T3 Code 7e935590](https://github.com/pingdotgg/t3code/tree/7e935590a054924f9ce4268e4defa0440c9135b8). The fixed [reference samples](../.agent-os/verify/thread-reference.json) are observations from that revision. Running the check writes only the Harness report. It never updates the limits.

All 20 series require complete, valid samples. For 19 series, exceeding either the reference median or p95 fails the job. The three concurrent starts (`parallel`) are temporarily advisory. The report still shows both timings and marks overruns as `over` with `blocking: false`. Single and prepared checkouts remain blocking. The tenfold goal requires both percentiles to be at most one tenth of the reference. Timings are in milliseconds. Heap size is in MiB. Comparisons use unrounded summary values. Each series discards three warmups and keeps twenty observations. The median averages observations ten and eleven in sorted order. The nineteenth gives p95.

## What changed

| Flow | T3 Code | Harness |
|---|---|---|
| Start | A local draft receives a prompt before asynchronous setup. Command receipts identify duplicate launches. | The pending composer accepts text during setup. A slot reserves capacity and the folder while Git and session creation run outside the admission lock. |
| Switch | The shell and thread projections have separate subscriptions. Running local threads stay subscribed across visits. | A single notification invalidates the appropriate list rows and the selected view. The Rust cache keeps sorting, pinning and folding authoritative. An explicit refresh or a failed lookup rebuilds the list. |
| Long conversation | The client maintains incremental timeline entries and supports paginated projections. | The first render mounts recent entries. The top sentinel loads earlier pages. Search expands the history. Unanswered questions and unseen updates extend the initial page. Rust still reads the ledger and sends the full snapshot. |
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

## Optional preparation while composing

Set `threads.prepareCheckout` to `true` in global Harness settings to prepare one detached copy while composing. It defaults to false. Selecting or restoring a busy Git project can run checkout hooks and filters before sending and uses disk space. Enable it only for trusted projects. Project settings alone cannot enable it.

The optimization applies to a repository root with its own Git directory when another thread holds that same folder. Linked worktrees and subfolders keep their normal path. No provider starts in advance. A send during preparation waits for the current job without holding the admission lock. Normal parallel limits still apply.

On send, Harness checks the common Git directory, both commits, the detached branch, status including ignored files, index flags and provider policy. It reloads session settings and the work skill before registering the session. A stale copy falls back to ordinary startup. A new selection or leaving the composer retires the unused copy. Cleanup keeps copies that may contain work. Git hooks, failed preparation or an abrupt exit may leave a worktree under the Harness home. Use `git worktree list` in the source repository to inspect them.

The additional `prepared` result measures send through adoption with a ready copy. It uses the same fixed T3 Code workspace limit. The benchmark checks the adopted path and reports time before send and combined time separately. The user benefits only to the extent that typing overlaps preparation. This comparison does not imply less total Git work.

On the Windows fixture, profiling the earlier 267 ms start attributed about 203 ms to status and 53 ms to compiling confirmation patterns. Git can reread file contents when the checkout and index share a timestamp second. During preparation Harness lets Git refresh its own index after that second. Sending or changing projects interrupts the optional wait. A Git operation already in progress can still take time. Harness never changes timestamps or reuses a previous status result.

For validation on a standard Git for Windows installation, Harness can launch the installed Git binary directly when its configuration and origins match the launcher. Other installations use the normal command. Only the last set of compiled confirmation patterns can be reused, with exact text and order. The current trust and gate decisions are always evaluated anew.

## Reproduce

Use a full Git checkout containing the pinned fixture commit, stable Rust, the desktop dependencies and Playwright 1.64.1 with the Chromium headless shell installed. The windows-latest job hands its desktop test executable to a separate windows-2022 runner in the same workflow. The timing job pins the OS generation and logs the CPU and volume. Hosted hardware can still vary. The comparison uses that executable for both ignored tests, with the same filters and flags as the local Cargo command. The new runner uses its checkout volume for all temporary projects. This separates timing from compilation and cache writes. The report includes operating system, available parallelism and tooling versions. For local measurements set `PLAYWRIGHT_ROOT` to the directory containing its node_modules folder. Run from the repository root.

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
the lists of available media. Only the transfer to the webview is incremental. Both
sides keep a single prior conversation. The caller supplies its revision, and the
host returns complete metadata plus the changed range of each transcript. The
range can replace an old card or folded turn, truncate history or append new text.
Switching ID or losing the base revision returns the full view. The webview rejects
invalid ranges and retries once without a base. The cache is never a recovery log.

Run `cargo test --locked -p harness-core --test history_updates -- --nocapture`.
Set `HARNESS_HISTORY_TIMINGS=1` for 3 warmups and 20 comparisons of loading the
same ledger and serializing either a full view or an update. This excludes Tauri
transport, authorization of media, provider work and rendering. The default test
asserts a size bound and reconstruction after a missed revision without timing CI.
