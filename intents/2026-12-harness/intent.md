---
id: 2026-12-harness
status: draft
rev: 3
supersedes: null
---

# Run agent-os work from one desktop app, with any of my agents as the main agent

## Who and why

The user runs agent-os work every day with Claude Code and Codex, and wants Gemini (Antigravity) in
the same flow. Two earlier attempts at an orchestration app taught what to avoid. The Factory grew
a server, Keycloak and Kubernetes before it had a first user ("too much around it"). wow grew so
many settings that keeping it configured became work of its own, and it was released without ever
running against a real Claude, Codex or Outlook. Running many agents side by side also left many
Node processes eating CPU.

The agent-os beta (`experimental/agent-os-beta` on `agent/beta-skeleton`) showed what a run needs:
one entry that picks a journey and a stage, playbooks that hand over to the next stage, roles for
subagents, and a gate that refuses edits and "done" until the playbook's conditions hold. It also
showed that text alone was not enough: without the hook, runs skipped the playbook.

## What the user needs

- One desktop app on Windows where a thread starts with or without a project.
- A main agent they pick among Claude Code, Codex and Gemini, which runs agent-os playbooks on its
  own and delegates to workers. Which provider takes which role is a default they can change per
  task.
- The same playbooks and the same gate whichever provider is the main agent.
- No settings to maintain except the connection to each provider. Settings are files the main
  agent edits, with a log and Undo.
- Performance first: Harness itself runs no Node processes.
- Auto update from the first release, so they download the installer once.
- agent-os stays its own project, updated on its own schedule. Harness reads it as it is.
- (rev 2, 2026-12-12) To see what agents produce in the thread itself: coloured code, tables they
  can copy, math, diagrams, charts and pages the agent draws, and files such as PDFs and CSVs,
  without opening them elsewhere. They can mark up a picture and send it back.

- (rev 3) After stepping away, the user can see what changed, who did it, which checks passed
  and what still needs their attention in one thread. They can steer the work, keep a visual next to
  the conversation and restrict where each project sends work.

## Not wanted

- A server, sign-in to Harness, or anything that resells tokens or handles provider logins.
- Settings pages to keep in order.
- Several threads in parallel in the first version.
- Model-written summaries of what agents did.
