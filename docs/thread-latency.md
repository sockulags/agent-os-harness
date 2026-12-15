# Thread startup on Windows

The target is one tenth of T3 Code's time for both an interactive conversation and a usable workspace. A local render, a server receipt, a ready checkout and a provider response are separate events. The measurements below cover parts of the first and third events.

## What T3 Code does

The comparison uses [T3 Code 7e935590](https://github.com/pingdotgg/t3code/tree/7e935590a054924f9ce4268e4defa0440c9135b8) and Harness 6a281cb plus U130. The following paths refer to that T3 Code revision.

* `apps/web/src/hooks/useHandleNewThread.ts` routes to a local draft before reading project defaults. A new draft can receive an initial prompt. The browser test in `components/ChatView.browser.test.tsx` sends while Git status is pending.
* `apps/web/src/components/ChatView.tsx` displays optimistic messages, tracks setup progress and queues messages behind runs in preparing or starting states. The optimistic message reducer drops late updates after navigation. A failed launch can return the user to the draft.
* `apps/server/src/orchestration-v2/ThreadLaunchService.ts` claims a command, records the thread and initial message, reserves preparation and holds the workspace before forking preparation. Replaying a command reuses its receipt. A receipt can arrive well before files exist.
* `apps/server/src/workspace/TaskFolders.ts` coordinates repository preparation and rollback. `vcs/GitVcsDriverCore.ts` checks the root and tracked subfolders, separates branch creation from checkout, uses a configured worker count or Git's automatic mode, and supports sparse paths. Cancellation during setup can clean up the checkout before the provider starts.
* `apps/web/src/state/threads.test.ts` checks that local running threads stay subscribed across view changes and remain subscribed until their own stream shows the stop. Remote threads can retain shell alerts without keeping detail streams active.

## Harness

Harness already has a local new thread form. The previous flow waited for session creation and a view read before showing the conversation. U130 renders the pending message in a separate React component. Enter submits text and Ctrl+Enter uses the alternate delivery mode. Slash commands and attachments use the full thread composer. Pending text is held in memory until a thread ID exists. A process exit during this interval can lose follow-ups. A failed checkout returns pending text to an editable draft. A late successful launch does not navigate away from another thread.

The Rust admission lock still protects parallel limits and checkout ownership. A running session in the exact folder makes history lookup unnecessary. Otherwise admission skips archived and projectless rows and can stop on the first exact held folder. The metadata list still costs a directory scan. The new session and Git work run on the blocking pool. `threads.checkoutWorkers` defaults to 6 on Windows hosts with up to four available logical processors, 12 on larger Windows hosts and zero elsewhere. Zero selects automatic parallel checkout. The gate reads the root and HEAD together and retains the unborn repository fallback.

An unoccupied project normally reuses the checkout. A parallel thread starts at detached HEAD. A builder additionally copies tracked changes and untracked files and takes a snapshot. These are distinct operations. A fast parallel thread result cannot establish builder latency.

## Measurement protocol

Windows, Git 2.54.0.windows.1, Chromium 156, a clean 495 file checkout at 6a281cb. Discard three warmups and retain twenty samples per series. Report the median of the middle two samples and the nineteenth sorted sample for p95. Each product ran separately. These are development and test builds.

1. In Chromium hold the launch request open. Start timing at Enter with the same prompt in each app. A MutationObserver checks for the prompt in the Harness pending section with its follow-up field. In T3 Code it checks that the prompt has left the editor and is present in the document. Capture the next animation frame callback too. The Harness development preview uses a simulated API. The T3 Code browser fixture uses its fake environment with a worktree selected. Verify Harness accepts typing before releasing the request and carries text and focus into the loaded thread. T3 Code's editor reported editable when checked after the update. The observer selectors and test environments differ and an animation callback runs before paint.
2. Set `STUDY_FIXTURE` to a local clone at 6a281cb containing README.md. Run `cargo test isolated_thread_latency -- --ignored --nocapture`. The test clones it into a temporary directory, creates a waiting thread and measures admission through session ownership and adoption. The first number after the sample index ends at checkout. Run the same test copied into an unmodified baseline for comparison.
3. Use T3 Code's `ThreadLaunchService.test.ts` fixture with the same commit on main. Launch unique commands and branches through the web launch input, time the receipt and then wait for the projected run to reach starting with a worktree path. No model is started. The projection read adds time. The two products use different branch semantics.
4. Repeat with other repository sizes, cold starts, dirty builders, parallel starts, thread switching, cancellation, recovery and live providers before drawing a conclusion about the full experience.

## Results

Measurements are in milliseconds. The backend timings exclude transport and provider startup. Neither series measures a complete native desktop launch.

The [individual samples](thread-latency.csv) list DOM and frame times for browser rows, receipt and run starting times for T3 Code server rows, and checkout and adoption times for Harness baseline and U130 rows. Both columns start at the same event within each trial.

| Interval | Median | p95 |
|---|---:|---:|
| T3 Code prompt in DOM | 34.65 | 78.90 |
| Harness prompt in DOM | 1.80 | 2.50 |
| T3 Code next frame callback | 42.35 | 91.30 |
| Harness next frame callback | 8.35 | 15.00 |
| T3 Code launch receipt | 4.33 | 5.25 |
| T3 Code run starting | 736.19 | 824.00 |
| Harness before U130 through checkout | 351.26 | 516.17 |
| Harness U130 through checkout | 343.17 | 423.00 |
| Harness before U130 through session adoption | 687.74 | 837.71 |
| Harness U130 through session adoption | 663.01 | 774.01 |

The median DOM update cleared the tenfold threshold. The next frame callback was about 5.1 times faster. The two backend endpoints differed by a factor of 1.11. The change from 688 to 663 ms within Harness is small relative to the spread. These samples do not establish a repeatable backend speedup.

At this T3 Code median, the backend budget is 73.62 ms. Checkout by itself exceeded that. An exploratory Node script prepared detached worktrees in advance. Claiming a copy with an exclusive file, comparing both HEADs and checking status including ignored files still took 250 ms at the median across 40 trials. This excludes session creation. The next experiment should measure a validated prebuilt checkout and session separately, including stale HEAD, changed policy, hooks, cancellation and cleanup. U130 does not create speculative checkouts.

## Checks

The desktop build passed with a bundle size warning. All 189 desktop tests and 435 Rust tests passed. The manual timing test also passed separately. Formatting, Clippy and the whitespace check passed on stable Rust. T3 Code passed 17 selected web tests. Its original launch suite passed 8 of 9 tests. The remaining Windows assertion compared `'create  \r\n'` with `'create\n'`. The instrumented launch and browser runs passed separately.
