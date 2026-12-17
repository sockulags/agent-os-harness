# Working in one thread

## Setting up Agent OS Work

Open **Settings → Agent OS version** and choose **Use latest main**. Harness uses Git
to download [Agent OS](https://github.com/sockulags/agent-os) and checks the Work skill
in `plugins/agent-os-work` before switching. The panel shows `main` and the commit
for new threads. Start a new thread to use that version.

Choose **Fetch newest** to get later updates. Open threads keep the checkout they
started with. If an update fails, the current checkout stays selected.

If you use a local folder or another repository, it stays selected until you switch.
The switch leaves local files untouched. You can restore the previous source from
**Settings → History → Undo**.

## Asking for a page or diagram

Ask for a diagram or an interactive HTML page in Work. The agent can show it in
the thread with `show_html` without starting an implementation run. Ask for a
file if you want to keep a copy. For a new standalone document, use a location
outside the project and any Git checkout, or `outputs/` in a non-Git workspace.
Your permission settings still apply.

Editing a project page still requires verification, even when the agent previews
it. If Agent OS reports that a check could not run, Harness shows the missing
observation and leaves the work unverified.

## Setting up Gemini

1. Install [Google Antigravity CLI](https://antigravity.google/docs/install/).
   Check `agy --version` and `agy acp --help` in a new terminal. On Windows check
   that `%LOCALAPPDATA%\agy\bin` is on PATH and restart Harness. Use 1.5.26+
   for HTTP MCP in standard `agy acp`. The built-in provider uses this transport
   to read the selected agent-os skill.
2. Open **Settings → Providers → Gemini**. With CLI 1.5.28+, **Check sign-in**
   runs `agy login --status`. **Sign in with Google** asks `agy login` to open
   your browser. The CLI handles credentials. If the browser does not open,
   run `agy login` in a terminal. On earlier versions start `agy` interactively.
   Existing enterprise or API credentials may work even when the local sign-in
   check is inconclusive.
3. Choose **Probe Gemini**. This sends model prompts and uses quota. The probe
   runs in a disposable folder. It calls `gate_status` and reads a test
   `SKILL.md` through the same short Work invocation used by threads. Choose a
   model from the list returned by your account.

Run the new probe once after upgrading from 0.8.4. Repeat it after changing
Antigravity permissions. Work requires Default mode and evidence that Harness can
block an edit and a terminal command. Explore requires both checks again in Plan
or another eligible read-only mode. Each attempt must reach Harness and leave
the target file absent. If the agent declines to try or a Google rule decides
before Harness can, inspect [Antigravity permissions](https://antigravity.google/docs/permissions/).
A probe samples behavior in one folder. Project rules and hooks can differ.

When the running-turn check passes, Harness uses Google's
[ACP steering](https://antigravity.google/docs/ide/extensions/acp/) for new
instructions. Otherwise they wait for the next turn. If delivery is unconfirmed,
check the thread before sending again.

## Starting Work

Type the request directly. In a new Work session Harness asks the provider to load
the agent-os `work` skill through `harness.read_playbook({"path":"SKILL.md"})`.
That tool reads from the agent-os version selected for the session. The provider can
use the same tool for the playbooks and supporting files the skill calls for.

The skill is loaded into the provider's context when it reads the file. The thread
stores your original message. Further messages in the same session keep the existing
context. A new provider or a compacted session gets the skill reference again with a
bounded handover. Explore stays read-only and has no Work invocation.

## Overnight work

Start an idle thread with `/night until 08:00 Run the agreed tests and report the results`.
The cutoff uses the next occurrence of that local time. Use `/night` without a time
to stop when the assignment finishes. Starting with “Jag går och lägger mig.”
also shows a time picker. The ordinary permissions still apply.

On Windows the close button hides the window while work is active. Click the tray
icon to return. During night work Harness requests that Windows stay awake when
mains power is adequate. The screen may turn off. A cutoff pauses the thread,
cancels the turn, workers and checks, and retains waiting messages in the thread queue.
After exiting the application, review interrupted work before continuing.

## Change or stop a task

Send a direct instruction such as “Change the goal to documenting the CPU load”,
“New scope: editor only” or “Replace the acceptance check with a CPU log. Reason: the freeze is gone”.
Harness saves the message and the previous check, stops workers and requires fresh evidence.
Questions and quoted examples leave the check in place.

“Close without verification” ends the task and keeps incomplete results visible.
“Cancel this run” records an interruption. “Arbetet klart, arkivera tråden” closes the
task and archives the thread after the reply when no more messages are waiting.

Choose a project and describe the result. The project name opens its guidance, checks and role
assignments. Choose an override there to change the next worker in this session. Running workers
keep their assignment. A plan records what the agent proposed at the time. Check the current
routes before starting it.

## Limit a project's providers

For a project that may only use Codex, put the following in its `.harness/settings.json`.

```json
{ "roles": { "allowedProviders": ["codex"] } }
```

A global list in `~/.harness/settings.json` limits every project. When both lists exist,
providers must appear in both. An empty list disables all providers. Omitting both lists keeps
the existing provider selection. An ordered list allows fallback only within that list for
unpinned work. Requiring a different provider for review can leave a one-provider project
blocked. Change policy deliberately if that requirement does not suit the project.

To limit a capability probe to one model, set `probe.models.codex` to an exact model ID in
the global settings file. Harness checks that the provider selected that ID before prompting
and after session load. Probes run real turns and can consume provider usage.

## Stay oriented

- Press Ctrl+B to toggle the thread list and Ctrl+F to search the current conversation.
- Open Inbox beside Mission Control when decisions are waiting. Answer a question there
  or choose Review in thread to inspect a plan or permission request in context.
- In a thread, choose Decide later to keep an unfinished reply while the thread stays open.
  Select Review to continue typing. Switching threads or restarting clears the reply.
- Open a waiting worker to see its question. Expand a finished worker to check its model and report.
- Open Mission Control to search across threads, projects and workers. A warning about
  overlapping files links to each affected thread.
- Bookmark a message to return to it. Text drafts and bookmarks stay in the local webview.
  The webview also saves draft attachment references. Keep the underlying files available.
- Each file appears once per turn, even when the agent both shows it and links to it.
- Click a diagram, picture or supported file to open a separate desktop window. For an
  interactive page, choose **Open in a window**. You can move it to another monitor and
  continue working in Harness. Esc closes the focused viewer. **Send to composer** puts
  an annotated picture and your note in the original thread's draft.
- Each page opens as a fresh copy. Pin the inline visual to keep its current interactive
  state in view while writing. Show work returns to the overview.
- HTML files and complete pages keep their own colours. A short HTML fragment uses
  Harness theme defaults. A complete page can opt in with `<meta name="harness-theme">`.
- In a diagram, drag or scroll to move, Ctrl and scroll to zoom, and Fit shows all of it.
- A thread that waits for you, or that you paused, keeps its folder. A new thread in the
  same Git repository then gets its own copy under `~/.harness/thread-worktrees`. Archiving
  the thread removes that copy when it has no uncommitted files and its commit is on a
  branch. Project decisions and `.harness/settings.json` come from the original folder.
- Pause before editing files yourself. When resuming, describe what changed. The agent gets
  pending instructions with the request to recheck the project.
- Undo is limited to the last accepted builder patch on existing files in the open session.
  It checks the current branch, commit, index and file contents before reversing the patch.

## Recover a message

While a new thread starts, Enter queues plain text and Ctrl+Enter selects alternate
delivery. An interrupted launch without a thread ID leaves follow-up notes in New
thread. Each follow-up has its delivery choice and the unfinished draft stays separate.
Check whether the original thread exists before submitting it again. Notes
are never sent to a different launch. Draft recovery depends on local webview storage.

After the ID arrives, the composer waits for earlier follow-ups. A host error holds
the rest in order, separately from anything you are typing. Compare the first message
with the conversation and the waiting queue before choosing Already received or
Resend first. Move all to draft combines the texts for editing and sends nothing.

The desktop saves ordinary prompts and waiting messages in the thread folder.
Accepting a send means the desktop has taken responsibility for it. A provider reply
acknowledges a prompt. In-turn delivery needs an explicit injection receipt.
An interrupted delivery may already have reached the agent. Review unconfirmed
messages before restoring or dismissing them. A recorded user line alone does
not prove receipt. Unsent night work can resume after a clean turn within its cutoff.

## Review a result

Auto permits routine actions without a plan approval. It still requires evidence for code
changes. A question remains unanswered until someone responds. Closing it gives no permission.
The overview separates the task list from worker progress. Open Changes for the repository
diff, Verification for checks and artifacts, Review for reviewer reports and Decisions for
recorded choices. The checkout can include human edits. Treat the diff as a view of the
checkout, not a record of authorship.

Required review findings go back to the agent automatically, at most `gate.reviewRounds`
times (three) before the thread waits for you.

The report checks that evidence exists and is current. Inspect the artifact to decide whether
it supports the claim. Screenshots establish appearance. To check persistence, save a value,
restart the application and read the value again.

Open Verification after returning to a thread. Required rows come from the current
bounded goal. Missing rows have no matching report entry. Changes to the goal also
show which criteria were retired. A reported pass in a blocked, interrupted or
unconfirmed run still needs inspection. Closing the task does not verify it.

Evidence matches means that the accepted report and linked artifacts still match
their saved digest, the checkout matches the report stamp and any recorded review
scope still matches. For a dirty checkout the comparison needs a review stamp too.
Older records may lack these fingerprints. Refresh after changing the checkout or
an artifact while the dialog is open. Refresh reads saved results without rerunning
checks. A commit identifier alone omits local changes.
