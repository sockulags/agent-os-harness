---
id: 2026-12-projects
status: draft
rev: 1
supersedes: null
---

# Keep work that belongs together in a project, across repositories

## Who and why

The user runs many threads in Harness. Work toward one goal often touches several repositories and
takes several threads. Today each thread stands alone: the user starts every one, carries what one
thread learned to the next, and keeps the overview in their head.

## What the user needs

- Single threads stay as they are.
- A project holds one or more repositories. The user adds them by hand or an agent does it. The user
  should not have to think about which repositories a task needs.
- Each project has a chat. Its agent starts threads, follows them, and says when something is done
  or needs the user.
- Projects feel like projects in Claude Code: one chat, threads, repositories and shared memory in
  one view.

## Decided with the user on 25 December 2026

| Question | Answer |
|---|---|
| A chat of its own for each project | Yes. Its agent starts and follows threads |
| May the agent add repositories | Yes, directly, from the computer or the user's GitHub |
| How far threads go on their own | Left to us. Same trust levels and merge flow as single threads |
| Where projects are shown | A view of their own. The sidebar lists only their names |
| First version | Plan for everything, build in order, the simple whole chain first |

## Not wanted

- Settings to maintain for each project.
- A server, or projects shared between people.
