---
id: 2026-12-projects
status: draft
rev: 1
---

# Plan

Steps ship in order. Each is a release the user can try. Step 1 is the simple whole chain.

## Step 1. The whole chain, simple

### U166 Store projects and their repositories

Cover P2, P3, P5 and P6 in the core and the contracts. Check a missing and a broken file, duplicate
names, the same repository in two projects, and that older threads open unchanged.

### U167 Give the chat its tools

Cover P4, P7 to P10, P15 and P16. The app installs the way in, as it does for `watch_pull_request`.
Check with the scripted agent that a chat adds a repository, starts a thread there and reads
it, and that ids from another project are refused. Check a clone, a repository already on the computer,
a failed sign-in and a higher trust level.

### U168 Tell the chat what its threads do

Cover P11 to P13. Check a finished thread, an error and a question, news that arrives while the chat
works, a restart in between, and the limit on automatic turns.

### U169 Show projects

Cover P1 and P17 to P21. Check the view with sample data in light and dark, narrow and on an
emulated phone. Drive the app from a new project to a finished thread with the scripted agent.

## Step 2. Move threads and keep files

### U170 Move a thread into a project and out again

Cover P25.

### U171 Project files

Cover P22.

## Step 3. Work by itself

### U172 Schedules and pull requests in a project

Cover P23.

### U173 Projects on the phone and in backups

Cover P26 and P27.

### U175 One summary after time away

Cover P28.

### U176 Let the agent keep memory and schedules, and the user look them over

Cover P29 to P31.

### U177 Let threads share files and a plan

Cover P32 and P33.

### U178 Let a thread hand over work

Cover P34.

## Step 4. Several repositories in one thread

### U174 One thread, several repositories

Cover P24. It changes working copies, review and merge, so it comes last and gets its own spec
revision first.
