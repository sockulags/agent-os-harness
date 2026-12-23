# Field checks for daily work

## 2026-12-16 · U149 · 0.8.1 plus candidate changes

The base was `c79f79b`. Desktop behavior was tested through `75d1697`. The follow-up
verification tools are in `ddea458` and `1eeaa9d`. These checks still require the
owner's Windows environment. Keep real projects, transcripts, account identifiers,
provider output and private paths outside the repository.

| Unit | Status | Required observation |
| --- | --- | --- |
| U6 | Unverified | Record a Windows probe with live Claude Code, Codex and Agy. The historical signed 0.1 to 0.2 update needs its own observation. |
| U12 | Unverified | Repeat the same investigation in a real project on the same base with Claude and Codex each leading. Record the stage, playbook read, relevant gate decisions and end of both runs. |
| U19 | Unverified | Take one real feature to an authorized pull request. Record provider roles, the integrated change, independent findings, corrections and evidence for the final revision. |
| U27 | Unverified | Record a week of the owner's ordinary use, including any settings file opened by hand, why it was needed and which problems recur. |

### Local checks completed

Linux x86-64, Debian 13, Rust 1.100.1, WebKitGTK 2.54.3, Node 24.22.3 and
Chromium 156. The desktop ran in an isolated virtual display with its built
frontend. The agent was the project's scripted ACP process. Temporary playbooks
and temporary Git projects exercised the local contracts. No live accounts,
real project data, released installer or real beta deployment were used.

* Passed. A Swedish question without a project produced an answer, five ledger
  entries and the same answer after the process restarted. Three further
  tests created a thread and draft with the 0.8.1 binary and opened both in
  the new binary using the same profile. They exercised the initial live
  chunk and hard termination with a queued correction. The local binary
  switch does not establish that the signed update path works.
* Passed. With a prompt waiting for the agent to finish and a correction queued,
  termination preserved both. The restarted desktop held Send now until the user
  resolved the uncertain delivery. The receiver got the correction once.
* Passed. Two scripted provider definitions each read the investigation playbook
  and ended the run. A separate builder test refused obsolete work before and
  after reopening a thread with a revised goal. Review-cycle tests exercised
  required findings, corrections and re-review. Explicitly failed checks and
  replaced artifacts did not yield current proof.
* Passed. Five local CLI probe cycles produced two ready scripted providers
  and one signed-out fixture per cycle. No running Harness, fake-agent or Node
  processes remained after those cycles. This measures the CLI fixture only.
* Passed. Settings changes, undo, project restrictions, quota holds, night
  cutoffs, expired approvals and stale launches have local regression tests.
  Real sleep, adapter resource use and recovery after an installed update remain open.

### Shortest remaining Windows run

1. On a clean Windows profile, record the OS, Harness build, WebView2 version,
   selected agent-os revision, adapter versions and starting Git revision. Use the
   [Windows verification commands](development.md#verification) for the scripted
   restart test first. Check that the ordinary installed app can reopen an old
   thread and start a question without a project.
2. With explicit authorization to consume provider quota, run
   `node .agent-os/verify/accounts.mjs claude codex gemini`. Keep the generated
   directory private. Record the nine common outcomes and Gemini steering. The helper
   requires authentication, a working prompt, allowed and refused writes, MCP,
   cancel and resume for its pass flag. Explore and usage have separate results.
   For Gemini, verify access through ACP even if `agy login --status` is
   inconclusive. Record the CLI version. Check two projects with distinct
   local instructions, a worker in its own checkout and a reopened thread.
   Confirm that the selected Work skill loads, then refuse an edit and an
   output-redirection command under Ask. Repeat in Explore when available.
   Check Git and the probe files. During a response send a unique instruction
   and confirm it appears once, or waits for the next turn on a failed steering
   check. Cancel another response and verify the next message after restart.
3. For U12, start each lead on the same clean, approved project revision with
   the same selected beta. Use the same question about the path of a field from
   form input to storage. Verify stage and tool events, an attempted premature
   change under Ask, the absence of edits, the answer and reopening. Include
   Agy when its required capabilities are available.
4. For U19, select a bounded issue with two observable checks. Change one check
   while the builder works, reject the obsolete result and inspect the new
   integration. Have a different provider review the actual checkout. Repeat a
   failed check after the repair, then compare the review stamp, report, linked
   artifacts and final diff. Obtain project publication authority before opening
   the PR. Keep any private link in the owner's record.
5. For a modern upgrade, retain a waiting message, a draft with an attachment
   and an old thread. Observe a signed update during work and confirm that
   application waits for idle. Reopen each item and record both installed
   versions and signature verification separately from the historical U6 run.
6. During the U27 week use agent-requested settings changes and Undo. Record
   start, stop, sleep, recovery, pending decisions and quota handling as they
   occur. At the end of each day record any manual configuration, blockers and
   residual processes by owner. Keep the four gates open until each has its
   own dated observations.

### Record for each attempt

Record the unit, outcome (passed, failed or unverified), UTC date, OS and
versions, initial and final revisions, expected and observed behavior, manual
interventions, sanitized evidence reference and next action. Include direct
inspection of the actual result even when the evidence fingerprints match.
