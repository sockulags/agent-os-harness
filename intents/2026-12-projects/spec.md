---
id: 2026-12-projects
status: draft
rev: 2
---

# Projects

Numbers are P1 and up, so they do not collide with the specs in `2026-12-harness`.

## Words

P1. A **project** is the new thing: a chat, threads, repositories and memory. What a thread works in,
    today called a project in the interface, becomes its **folder**. The rename covers the
    interface, the user guide and the tool descriptions. Stored fields keep their names, so older
    threads, schedules and backups still open.

## The project

P2. Projects are stored in `~/.harness/projects.json`: id, name, repositories, the chat's thread id
    and when it was created. A broken file is reported and never overwritten, like
    `automations.json`.
P3. A repository in a project is a folder on this computer with Git in it. It has a short name,
    unique in the project. The same repository can be in several projects.
P4. The user adds a repository with the folder picker or by its GitHub name (`owner/name`). The
    chat's agent can do both with a tool, without asking. A GitHub repository that is already on
    the computer in this or another project is used where it is. Otherwise it is cloned with the
    user's own Git sign-in to `~/.harness/repositories/<owner>/<name>`. The agent may only clone
    repositories the user can write to, so text it reads cannot make it bring in a stranger's code.
P5. The project lists its repositories (P31). Removing one only
    takes it off the list. Its folder, threads and clone stay.
P6. A thread belongs to at most one project, stored in the thread's metadata. A thread without a
    project behaves exactly as before.

## The chat

P7. The chat is an ordinary thread without a folder, owned by the project. It keeps its history,
    cards, attachments, model choice and trust level. The user picks its agent among the same
    providers as elsewhere.
P8. The chat's agent gets these tools, besides those every thread has:

    | Tool | What it does |
    |---|---|
    | `project_overview` | Name, repositories, threads with their state, and memory |
    | `add_repository` | P4, by path or by GitHub name |
    | `start_thread` | Starts a thread in one repository with a title and a full brief |
    | `read_project_thread` | The latest messages of one of the project's threads |
    | `message_thread` | Sends a message to one of the project's threads |
    | `write_project_memory` | Adds, changes or removes a line in the project's memory |
    | `remove_repository` | Takes a repository off the project. Its folder stays |
    | `write_project_schedule`, `remove_project_schedule` | P30 |

    A thread that is not the chat also gets `hand_off` (P34).

    Each works only within its own project. The app refuses a thread or repository from elsewhere,
    whatever id the agent gives.
P9. The chat's agent does not change code itself. It starts a thread for work and answers simple
    questions directly. In Auto, a file change outside its own folder and the project's folder waits
    for the user. Shell commands follow the ordinary rules.
P10. A thread started from the chat has the chat's trust level, never a higher one, and the chat's
    provider unless the agent names another allowed one. Parallel limits, queues and working copies
    follow the rules for single threads. When all slots are busy the agent is told so. The chat cannot
    write to a thread that has more trust than itself, such as one that was moved in.
P11. When a thread in the project finishes a turn, stops on an error or asks a question, the chat's
    agent gets one message about it when it is idle. News from several threads that arrive together
    become one message. The message is marked as coming from Harness and grants nothing.
P12. The chat's agent never answers a permission request or a plan for the user. Questions from
    threads show in the project view and are answered there or in the thread.
P13. Messages between the chat and its threads stop after 20 automatic turns of the chat
    without a word from the user. The chat then says that it waits. The limit is the setting
    `threads.projectTurns`.

## Threads in a project

P14. A thread works in one repository. The first prompt names the project's other repositories and
    where they are, so the agent can read them. A task that changes several repositories becomes one
    thread for each. The chat keeps them together. P24 lifts this later.
P15. Threads get the project's memory with their first prompt and again when it has changed. They
    can add to it with `write_project_memory`.
P16. Project memory is separate from the decisions a repository already has. A thread gets both.
    Memory is context and grants no permissions.

## The view

P17. The sidebar has a **Projects** list over the threads, with only names and a mark when
    something waits for the user. The project's threads are not in the ordinary thread list. Questions
    for you, search and the keyboard shortcuts still cover them.
P18. A project opens in its own view: the chat in the middle, and beside it the threads by state and
    the files. Repositories, schedules and memory are one row each there, and open the overview (P31). In a narrow window and on the phone the side is a sheet.
P19. Opening a thread from the project shows it as today, with a way back to the project.
P20. **New project** asks for a name and what it is about. Repositories are optional. The first message
    goes to the chat.
P21. Archiving the chat archives the project and its threads and can be undone. Nothing on disk is removed
    beyond what archiving a thread already does.

## More than the first step

P22. Files. A project has a folder, `~/.harness/project-files/<id>`, that its chat and threads can
    read and write, with uploads from the user. The project's side lists it together with images,
    videos and documents that the threads showed or were given. Source code is left out.
P23. Schedules and pull requests. A schedule can belong to a project and write to its chat as the
    user's own words. It waits while the chat is busy. A watched pull request wakes its thread, and
    the chat hears when that turn ends (P11).
P24. One thread can change several repositories, with a working copy, a review and a pull
    request for each.
P25. An existing thread can move into a project and out again, with its history.
    The thread must be idle. Its repository joins the project, and the chat is not woken by it.
P26. The phone can create projects and gets notifications about them. Backup covers projects.
    An imported project starts no turn before the user has written in its chat.
P27. Questions from the project's threads show in the chat as well as in the thread. An answer in
    either place counts in both. Permissions can be answered in the chat, since all of what they
    allow shows there. Plans open in their thread.
P28. When the user is back after `threads.awayMinutes`, the chat shows one summary of its threads:
    what stopped, what is done and what works. What waits shows as its question right under it (P27). Harness builds it from what is saved, so
    it costs no turn. While other threads work, the chat's turns about news send no notification.
    Questions and problems always do.
P29. The project's agents save rules, preferences, decisions and lasting facts to memory by themselves.
    Each line knows whether an agent saved it, and when. An agent names the line it changes by its
    words, and cannot change the user's own.
P30. The chat's agent can make, change and remove schedules for its own project, at most 20. A
    message from such a schedule is marked as the agent's. It grants nothing, counts as an automatic
    turn of the chat (P13), and never starts a project that came with a backup (P26). A change by the
    user makes the schedule the user's.
P31. The overview gathers the project's description, memory, files, repositories and schedules, and the
    words its agent is told. Everything there can be changed or removed. A file in the project's own
    folder is deleted. Any other file only leaves the list, until a thread shows it again.
P32. Every agent in a project is told the names of the newest files in the project's own folder, at most
    30. `project_overview` also names the files other threads showed, with where they are. For work
    that takes several threads or days, the chat's agent first writes a plan there and names it in each
    brief.
P33. The chat is a conversation. Its agent answers questions and ideas, and agrees with the user before
    unclear or large work. A follow-up goes to the thread that did the work, also a finished one. A
    thread is only started for new work. Large work is split over several threads that follow one plan (P32).
P34. A thread that meets work that is not its own hands it over with a title and what the receiver
    needs, and goes on with its own part. The chat's agent hears of it even while that thread works,
    and gives it to the thread that owns such work or to a new one. Harness copies the user's latest
    messages in the first thread word for word, up to five, and only those the user wrote there. They
    grant no permissions. The first thread shows where the work went until the user writes again.
    Work that only a thread's guess is behind waits for the user's word in the chat. A handoff counts
    as news (P11, P13), and at most 20 wait in a project.

## Decided by us, easy to change

- The chat's agent decides where handed over work goes, and not the first thread (P34). It knows all threads.

- The summary is made by Harness and not by the agent (P28), so it is there at once and is free.
- The user is away after 30 minutes without a tap or a key in the project's chat (P28).
- A moved thread keeps its own trust level (P25).
- Overview and settings are one page, so there is one place to look (P31).
- Removing something asks once more on the same button, and has no undo (P31).
- One repository per thread at first (P14). Review, merge and working copies already build on it.
- Clones go under `~/.harness/repositories` (P4), so nothing lands among the user's own folders.
- The chat inherits nothing from single threads. It starts empty with the project's description.
