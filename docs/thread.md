# Working in one thread

## Start a conversation

Choose a provider and type your request. A folder is optional. The shield
in the composer sets its permissions. The same chat handles questions, file changes and delegation.
Harness sends your message without selecting a workflow or requiring a report.
The folder's own guidance, provider configuration and saved preferences still apply.

Upgrading from 0.8 keeps conversations and leaves old Agent OS checkouts and settings
on disk. Harness ignores the old selection. A former Explore thread starts a fresh
provider session with **Ask me** and keeps its history. Start a new thread if a
provider session still remembers instructions from an earlier conversation.

A model change applies to the next turn. You can press Enter immediately.
If a turn is already running, a follow-up waits for the selected model.
Harness checks the model before sending. If the provider later reports a
different model, check the reply before continuing.

## Use skills when they help

Type `/` anywhere in a message. For example, try
`/present Compare the two options in a diagram` or `Compare them with /present`. The skill is
marked in the text, in the draft and in the sent message. Point at it or click it to see what
it does. If the first word
is not a skill, the composer says so before you send. `/proof` checks the latest work and
shows the evidence in the reply. A provider can also choose a
relevant skill from its short description. Harness exposes `list_skills` and
`read_skill` over MCP to the main agent and workers. A slash request names the
skill by reference. The full instructions are loaded on demand.

Open **Settings → Skills** to search, inspect, enable or disable skills.
Harness finds `<name>/SKILL.md` in the following places.

- Shared skills come from the Harness library and `~/.harness/skills`.
- Folder skills come from `.harness/skills` and `.agents/skills` in the active checkout.
- For Claude, Codex and Gemini, Harness also looks in the corresponding
  `.claude/skills`, `.codex/skills` or `.gemini/skills` under the folder and user
  home, plus `~/.agents/skills`. Each provider keeps its own native features.
  Disabling a listing here only affects access through Harness. A provider may
  still load a skill independently. Native commands unknown to Harness pass through.

A portable skill is a UTF-8 file up to 64 KiB with a name, description and instructions.
Use a short unique name. In case of a conflict the picker offers separate IDs.

```markdown
---
name: compare
description: Compare options before a decision
---
Show the trade-offs and name the assumption that would change your recommendation.
```

Choose **New skill** to save instructions across providers. You can also ask
the main agent to draft or improve a skill. Review it in **Skills** before activation.
For immediate activation, use `/save-skill compare Show costs and risks side by side`.
This authorizes one save for that name during that turn. Workers can read skills.
Only the main agent has the Harness writing tool. Edit shared skills, inspect previous
versions and restore a revision without losing later work.

**Install from GitHub** imports skills from a trusted public repository. Select a
branch or tag and optionally a folder containing a skill, skill folders, or a
`skills/` directory. **Update** checks the selected source again. A failed
download leaves the current library intact. For the optional Agent OS Work
instructions, use `sockulags/agent-os`, `main` and `plugins/agent-os-work`.
Invoke the installed skill with `/work`. Harness imports instructions and can read
relative text resources within a skill. It does not install plugin hooks, run setup
scripts or enforce a package's workflow. Some packages need additional provider tools.

## Editing files together

Click a file name in a reply, press `Ctrl+P` or choose **Open a file** in the thread's menu. The
file opens beside the conversation. It is the project's own file and not a copy, so agents, Git
and other apps see the same text.

- **Write by hand.** The file saves itself shortly after you stop typing, and before a message goes
  to an agent. Only what you write changes. Everything else stays byte for byte.
- **Comment.** Mark text and choose **Comment**, or press `Ctrl+Alt+M`. `Enter` sends it to the
  thread's agent with the file, the lines and the marked text. **Add more first** keeps it until you
  send several together. **Add to message** puts the place in the message box instead.
- **Name someone with `@`.** In a comment or a message, `@` lists the agents you have connected and
  the files in the project. When you write `@Codex`, the main agent gives that part to Codex.
- **See what changed.** Changes made by an agent, or by another app, show in the text with what stood
  there before. You can go on writing meanwhile. Choose **Keep** or **Undo** for each one, or for all.
  `Ctrl+Z` works on them too. If you both changed the same words, the file's version goes in and
  yours stands as the text before, so **Undo** brings it back.

If the file changed on disk since you last saw it, Squad joins the two instead of saving over it.
Text files up to 2 MB inside the thread's folder can be opened. A file that mixes Windows and Unix
line endings opens for reading only. To turn a Markdown file into a Word document or the other way
round, ask the agent.

### Add-ons

Squad is made for work with code. What else it can do is an add-on that you turn on under
**Settings → Add-ons**, or the first time you start Squad. When an add-on is off, it does not show
anywhere and your agents have no tools or instructions for it. Your files stay, and turning it on again
brings everything back. An agent cannot turn add-ons on or off.

### Slides

Slides is an add-on. Turn it on, then ask for a presentation. The `slides` skill writes it as one HTML file in the project whose
name ends in `.slides.html`. Each `<section>` is a slide of 1280 by 720 pixels. Click the file to see
its slides beside the conversation, one at a time. Go through them with the arrows above the slide or
the arrow keys. Any browser opens the file too.

Edit them by hand:

- **Change text.** Double-click it, or click it and choose **Edit text**. `Enter` is done and `Esc`
  leaves it as it was. Only the words you change differ in the file.
- **Move and size.** Click something and drag it, or pull its handles. It snaps to what is around it,
  and `Alt` lets it go free. The arrow keys move it, further with `Shift`, and size it with `Ctrl`.
  `Delete` removes it and `Ctrl+D` makes a copy. **Reset position** in its **⋯** menu puts it back.
- **Add pictures, video and sound.** Paste them, drop them on the slide or use the picture button.
  They are saved in a folder beside the slides, up to 100 MB each. **Replace** puts another file in the
  same place. Video and sound start with their slide when you present, and a click stops them. Video is
  silent until you choose **Play with sound**.
- **Change the numbers of a chart.** Double-click it, or choose **Edit numbers**. You can paste cells
  from Excel, Google Sheets or a CSV file. In the file, a chart is a table.
- **Change the look.** New slides look like Squad itself. When a presentation looks the way you want,
  choose **Save as style** in the slide's **⋯** menu, or ask the agent to save it as a template. Then ask
  for new slides in that style by name, in any project. To have it every time, say so in your
  preferences. **Change style** shows your slides in the styles you have, where you also edit, rename and
  remove them.
- **Arrange slides.** Press `O` to see them all. Click one to go to it, or drag it to another place. On
  a phone, hold it first. The **⋯** menu moves, duplicates and removes a slide. `Ctrl+Z` takes it back.

Work on them with agents:

- **Comment and name someone.** Click anything on a slide and choose **Comment** or **Add to
  message**. It works as in other files, and the agent is told which slide and lines you mean.
- **See what changed.** A slide that an agent has changed says so. **Show before** shows how it was,
  and **Keep** or **Undo** settles that slide. Changes to the shared design stand at the top.
- **Motion.** Ask the agent for transitions between slides, for things that come one click at a time,
  or for something that glides from one slide to the next. It plays when you present, and slides stand
  still while you edit. If your system asks for less motion, slides change at once.
- **HTML** shows the file as text.

Present:

- **Present** shows the slides over the whole screen, from the one you are on. Use the arrow keys,
  space, a click or a swipe, and `Esc` to stop. `B` makes the screen black, a number and `Enter` goes to
  that slide, and `O` shows them all.
- **Notes** stand under each slide. Write what you want to say, or ask the agent for it.
- **Speaker view.** With two screens, the audience sees the slide and you see your notes, the next
  slide and the time. **Swap screens** changes which is which. With one screen, press `S`.

Take them elsewhere:

- **Export** saves the slides as PowerPoint beside them, or opens the print window, where you save them as
  PDF with one page for each slide. In PowerPoint, text and tables can be
  changed, and transitions, clicks, notes, video and sound come along. Charts and what PowerPoint cannot
  draw become pictures. The letters look right on computers that have the same fonts. Squad's own typeface becomes one that
  comes with the system.
- **Open a PowerPoint file.** Click it, or find it with `Ctrl+P`, and choose **Open as slides**. The
  slides are saved in a new file beside it, and the PowerPoint file stays as it is. You are told what
  could not come along.

A slide runs no scripts and loads nothing from the internet. Its pictures are files in the thread's
folder, up to 10 MB each.

## Asking for a page or diagram

Ask for a diagram or interactive explanation. The built-in `present` skill guides
the agent to use an inline `show_html` figure with transparent background,
theme colours and responsive labels. Ask for a file if you want to keep a copy.
Complete HTML pages keep their original colours unless they opt into the theme.

The agent can also use three ready parts without being asked, when one says it better than text:

- **Difference** shows something before and after. Drag the divider across the pictures or amounts.
- **Steps** shows what happens in order. Drag the handle, or use the arrow keys, to read each step.
- **Choice** sets options side by side. Pick one to put its name in your message. Nothing is sent
  until you send it.

## Setting up Gemini

1. Install [Google Antigravity CLI](https://antigravity.google/docs/install/).
   Check `agy --version` and `agy acp --help` in a new terminal. On Windows check
   that `%LOCALAPPDATA%\agy\bin` is on PATH and restart Harness. Use 1.5.26+
   for HTTP MCP in standard `agy acp`. The built-in provider uses this transport
   to read shared skills.
2. Open **Settings → Providers → Gemini**. With CLI 1.5.28+, **Check sign-in**
   runs `agy login --status`. **Sign in with Google** asks `agy login` to open
   your browser. The CLI handles credentials. If the browser does not open,
   run `agy login` in a terminal. On earlier versions start `agy` interactively.
   Existing enterprise or API credentials may work even when the local sign-in
   check is inconclusive.
3. Choose **Test Gemini**. This sends model prompts and uses quota. The test
   runs in a disposable folder. It calls `gate_status` and tests
   `read_skill` with a disposable skill. Choose a
   model from the list returned by your account.

Run the new test once after upgrading from 0.8.4. Repeat it after changing
Antigravity permissions. Chat requires Default mode and evidence that Harness can
block an edit and a terminal command. The probe can separately check a provider’s
read-only mode. Each attempt must reach Harness and leave
the target file absent. If the agent declines to try or a Google rule decides
before Harness can, inspect [Antigravity permissions](https://antigravity.google/docs/permissions/).
A probe samples behavior in one folder. A folder's own rules and hooks can differ.

When the running-turn check passes, Harness uses Google's
[ACP steering](https://antigravity.google/docs/ide/extensions/acp/) for new
instructions. Otherwise they wait for the next turn. If delivery is unconfirmed,
check the thread before sending again.

## Dictate a message

Press the microphone beside **Send** or press `Ctrl+D` in a thread, project or new thread.
The first time, choose **Svenska** or **English**. Change the language or hide the microphone in
**Settings → General → Dictation**. Wait for **Listening** before you talk. Press the microphone
again to stop and review the draft.

Words appear at the caret. Words in italics can change as Squad hears more. You can type meanwhile.
If you edit an unfinished phrase, your edit wins and the rest of that phrase is left out.
`Enter` waits for the last words, sends the message and turns the microphone off. Press it again
to send what is on screen at once. The microphone also turns off when you leave the thread, when
you close the window to the tray and after five quiet minutes.

Open the book beside the microphone to add **Project words**. Enter up to 30 names, one per line.
`GitHub` helps the model recognize the name and keeps that spelling. To correct a recurring mistake,
write `GitHub = git hub, gitt hab`. The words after the equals sign are replaced only as whole
words in dictated text. Names and corrections work in both languages and stay on this device.
The project's threads share a list. A standalone folder has its own list, also used by its worktrees.

TinyASR writes both languages. KB-Whisper is larger and gets more Swedish words right. Choose it under
**Engine for Swedish** in the settings:

- **KB-Whisper small** downloads 145 MB the first time and runs on the processor. TinyASR shows the
  words as you talk, and KB-Whisper writes the final text after each pause.
- **KB-Whisper large** makes the fewest mistakes and needs an Nvidia graphics card. Press **Install**
  under the setting to download the engine (655 MB) and the model (3.1 GB). Squad and Referat use the
  same files, so if you have installed it in one of them, the other finds it. Until it is installed,
  TinyASR writes Swedish. The words appear after a short delay.

If the microphone or the engine is lost, the words on screen stay.

TinyASR downloads the selected language model and voice detector from GitHub on first use
(about 35–41 MB). Once cached, they work offline. Audio stays on the computer. This works
without Referat. Only one mode listens at a time.
On a phone, use the keyboard's own dictation.

## Hands-free

Hands-free is an add-on. Turn it on under **Settings → Add-ons**. If you used Squad before it became
one, it is already on.

Press `Ctrl+J`, or use the microphone at the foot of the thread list, and dictate or type.
Dictation needs its own app, such as Referat. Pasted text is heard after a short pause
and typed text on Enter. Ideas become notes. A clear request can find threads, open one
or give an agent something to do.

What happens then follows the permissions you have already chosen for the thread:

- In **Auto** and **Full** the message goes by itself after four seconds. A line shows the time.
  Say `vänta`, `stopp` or `nej`, press **Wait**, or change the text to keep it. A message that is kept
  goes when you press **Send** or say `skicka` or `send` alone.
- In **Ask me** it waits until you press **Send** or say `skicka`.
- A new thread starts in the project you name, or in that of the thread you have open, set up like the
  last thread you started. If no project fits, or that setup is no longer there, you choose in the
  new-thread form.

The agent has the same permissions as when you write to it yourself. Hands-free never allows
anything for it.

Open questions from all threads appear in the panel, one at a time. Say the number of an
option, or `svara` followed by your own words. In **Ask me** the answer is sent when you say
`ja` or `yes`. Otherwise it goes by itself after the same four seconds. Say `ångra` to change it, or
`nästa` to take another question first. `två, kör` and a click on an option answer at once.
These phrases are fixed and never go to a model.

Permissions, plans and several questions on one card appear there too, but you answer them with a
click. No words can give an agent leave to do something.

Everything else you say goes to Claude Haiku through your signed-in Claude Code and
counts toward its limits, together with your thread titles, the names of
your project folders and your notes. That model has no
tools. **Start over** clears the notes and the conversation.

### Talk with the microphone (experimental)

Dictation with the microphone is experimental and may change. It needs the dictation
component of Referat, a separate app, or **KB-Whisper large** from Squad's settings. Typing and pasting work without it.

Press `Ctrl+Shift+J`, or the microphone in the panel, and talk. The words appear while
you speak, and each thought is heard when you pause. If you keep talking, it is heard in
parts, so Harness can search and take notes meanwhile. Words that may still change only
show on screen. Fixed phrases always wait for a pause, so `ja, men vänta` is not a yes.

The microphone button appears when Referat's dictation component is installed, by Referat or as
**KB-Whisper large** in Squad. Harness
runs its own copy of that engine, which takes about 2.3 GB of graphics memory and is
released ten minutes after you stop. The sound stays on your computer. The text goes to
Claude Haiku as described above. Choose Swedish or English with **SV** or **EN** while the
microphone is off. It turns off when you close the panel, when you close the window to the tray and
after five quiet minutes. If you turn it off and on at once, it writes the last words
before it listens again.

## While you are away

On Windows the close button hides the window while work is active. Click the
tray icon to return. Your usual sleep settings apply. Review interrupted work
after quitting the app. If an earlier version saved a message with an overnight
cutoff, edit and send it again when you want to proceed.

## Start threads on a schedule

Open **Settings → Automation** and choose **New schedule**. Say what the thread should do, then
pick time, days, folder, provider and trust. Each run is a new thread that follows the same
permissions as one you start yourself, so with **Ask me** or **Auto** it can stop and wait for
your answer.

- Harness has to be open and the computer awake. With a schedule on, or a pull request watched,
  closing the window on Windows keeps Harness in the tray. Right-click the tray icon to quit.
- A run missed earlier the same day starts when Harness is back. Runs from earlier days are
  skipped, and the schedule says so.
- A run waits while the previous one still works or while all thread slots are busy.
- **Run now** starts an extra run and leaves the plan as it is.

## Let a pull request wake a thread

Open **Git** in a thread with a folder, unfold a pull request and turn on **Watch this pull request**.
Harness asks GitHub about it every other minute through GitHub CLI, and sends the thread a
message in three cases.

- Checks failed. Harness waits until every check has finished and tells of each revision once.
  After three failed revisions in a row it stops and notifies you, until the checks pass, someone
  comments or you watch the pull request again.
- Someone commented or reviewed. Only owners, members and collaborators count, so bots and
  strangers never wake a thread. The agents comment with your GitHub account. Harness therefore
  takes comments from your account during a turn, and ten seconds around it, as the agent's own.
  Write those directly in the thread instead.
- Every check has passed, and the thread left itself a task for that moment. Ask the agent for
  example to merge when the checks are green. It starts the watch with its `watch_pull_request`
  tool, and the task shows under the pull request and in **Automations**. The task is handed back
  once, after two looks at the same revision, so checks that start late are counted. A pull request
  needs at least one successful check. Skipped and neutral checks are allowed. Cancelled or unknown results prevent a green wake.

A running, paused or archived thread is left alone. News waits until the thread is free. The watch
ends when the pull request is merged or closed. The message gives no new permissions.

## Background commands

Claude can leave a command running and end its turn. The thread then stays **In progress** and its
agent keeps running until the command is done. The agent answers the result by itself, and each
step shows in the thread once it is done. **Stop** ends the commands too. Codex and Gemini do
not report background commands, so their agents still stop after the idle time.

If the agent's process ends first, Harness tells the thread what was lost and the agent goes on
from there. It does this once until you or another message reach the thread. If Harness itself was
closed, the thread waits under **Failed** instead, with **Continue**.

## Let one agent run a project

A project is for work that takes many threads or several repositories. Select **+** beside
**Projects** in the sidebar, give it a name and write in its chat as you would to a colleague.

- The chat's agent answers questions and talks larger work through with you first. It starts a thread
  for each new piece of work, in the repository it belongs to, and gives it what it needs to know. A
  follow-up goes to the thread that did the work, also a finished one. The threads show beside the chat. Open one to read or steer it,
  and go back with the project's name at the top.
- Name a repository in the chat and the agent adds it, from this computer or from GitHub. You can
  also add one yourself: open **Repositories** beside the chat and select **+**. A repository from GitHub that is not here
  yet is cloned to `~/.harness/repositories`. The agent can only clone repositories your account can
  write to. Removing one from the list leaves its folder and threads as they are.
- Mention something new in a thread, and its agent hands it over and goes on with its own work. The
  chat's agent gives it to a new thread, or to the one that owns such work, with your own words. The
  thread shows where it went. What a thread only guesses you want waits for your word in the chat.
- When a thread finishes, stops on a problem or asks you something, the chat's agent hears of it and
  tells you what matters. It never answers a question, a plan or a permission for you. Those wait in
  the thread, in the project's chat, under **Waiting for you** and as a number by the project's name.
- Answer in the chat or in the thread, whichever you are in. An answer in one place counts in both.
  A permission shows all it allows and can be answered in the chat. A plan opens in its thread.
- When you have been away from the chat for 30 minutes, **While you were away** sums up the threads:
  what stopped, what is done and what still runs. A thread that waits for you shows its question instead. It stays until you close it.
  `threads.awayMinutes` changes the time. While threads still work, you get one notification when
  the last one is done, and at once for a question or a problem.
- **Files** gathers images, videos and documents from every thread. Files you add there, and files the
  agents save for each other, lie in `~/.harness/project-files`. Open one of the rows under the files to remove one. One in
  that folder is deleted, and one from elsewhere, such as a repository, only leaves the list.
  Every thread is told which files the folder has. For larger work the agent first writes a plan
  there, and the threads work from it.
- **Schedules**, beside the chat, writes to the chat for you at set times, such as a look at the open pull requests every
  morning. If the chat is busy then, the message goes when it is free the same day. The agent can
  make, change and remove schedules too. One it made says so in the list, and its messages show as
  **Scheduled** in the chat. They grant nothing and count among its 20 turns without you. When you change
  one, it becomes yours.
- **Move to project…** in a thread's menu puts a thread in a project with its history and folder, and
  its repository joins the project. The same menu takes it out again. The thread must not be working.
- Threads the chat starts get the trust the chat has, and it cannot write to a thread that has more.
  In Auto it asks you before it changes files outside the project's own folder. Merging works as in any other thread.
- **Memory** holds what every thread in the project should know. The agents save rules, decisions and
  facts there by themselves, and you can add your own. They cannot change the lines you wrote.
- **Repositories**, **Schedules** and **Memory** beside the chat open one page with all of this, also on the phone: each line in memory with who saved
  it, every file, the repositories, the schedules and the exact words the agent is told. Change or
  remove anything there.
- After 20 turns without a word from you, the chat stops starting turns by itself and says so. Write
  to let it go on. `threads.projectTurns` changes the number.
- Archiving the chat archives the whole project, and **Undo** brings it back.

Work that needs changes in several repositories becomes one thread in each. Projects need GitHub CLI
only to add repositories from GitHub.

## Working in a folder

Choose a folder and describe the result. The folder name opens its guidance, checks and role
assignments. Choose an override there to change the next worker in this session. Running workers
keep their assignment. A plan records what the agent proposed at the time. Check the current
routes before starting it.

On the start page, the folder button over the message field opens your latest folders and the rest.

That dialog also offers a local map of the folder's features and tests. Nothing waits
for your answer there.

## Limit a folder's providers

For a folder that may only use Codex, put the following in its `.harness/settings.json`.

```json
{ "roles": { "allowedProviders": ["codex"] } }
```

A global list in `~/.harness/settings.json` limits every folder. When both lists exist,
providers must appear in both. An empty list disables all providers. Omitting both lists keeps
the existing provider selection. An ordered list allows fallback only within that list for
unpinned work. Requiring a different provider for review can leave a one-provider folder
blocked. Change policy deliberately if that requirement does not suit the work.

## What a folder's settings can do

A repository's `.harness/settings.json` can come from anyone, so it can only make the command
gate stricter. It can add confirmation patterns and lower limits. Harness ignores a folder's
attempt to loosen the gate, raise the default trust or change updates.

MCP servers named there stay off until you approve them. Open the folder button in the thread to
see each command, address and variable, then choose **Approve these servers**. Harness stores the
approval in your own settings for that folder. A changed server asks again.

To limit a capability probe to one model, set `probe.models.codex` to an exact model ID in
the global settings file. Harness checks that the provider selected that ID before prompting
and after session load. Probes run real turns and can consume provider usage.

## Stay oriented

- Press Ctrl+/ for every keyboard shortcut. Alt+↑ and Alt+↓ move between threads, Ctrl+K
  searches them, Ctrl+B toggles the list and Ctrl+F searches the current conversation.
- Each row in the thread list names its folder. A running thread also says how far its task
  list has come, or what it is doing, and for how long.
- When a question is out of sight, a bar over the composer says how many decisions wait.
  **Show** scrolls to the question or opens the worker that asks. Alt+1–9 picks an option
  of an ordinary question, and so does the digit alone when you are not writing. The first
  press shows a question that is out of sight. Plans and permissions always need a click.
- On a plan, **Approve and start** and **Reject and stop** are at hand, and what you write in the message field goes
  as a change to it. **Change agents** holds the assignments for new workers. When a provider in the
  plan has almost nothing left, that line says so, and the button beside it asks for the same plan
  with another provider for its steps.
- The start page is only for starting something new. A question stands in its own thread. In a project
  you can also answer it in the project's chat. The sidebar shows who waits and what they ask.
- While a question waits, **Stop** is in the thread's **⋯** menu.
- With one open question in a thread, the message field answers it. A card with several questions has its own field, and the message field writes to the agent. A line over the field says where
  the text goes, and lets you send it to the agent as a message instead.
- When an agent asks for leave while checks or other agents are not done, the card says so.
  **Finish the checks first** makes the agent wait for them and then ask again.
- After a turn that changed files, ran checks or left steps undone, one line sums that up
  with the next step. An answer that changed nothing has no such line.
- Select **Go through 3 questions** at the top of the sidebar's lists to answer the open questions one at a time,
  permission requests included. The next one comes when you answer, and **Answer later** puts one off.
  A plan shows all its steps there.
- An agent can ask up to four questions on one card. Each answer brings the next question, and the last one
  sends them all together. **Back** or a line at the top leads to an earlier question. **Let the agent choose the rest**
  keeps your answers and sends the agent's own recommendations for the others.
- **Answer later** puts a question off. On plans and permission requests it says **Decide later**. It then waits under **For later** in the
  sidebar and is no longer counted. **Go on without** closes it: the agent
  is told that you did not answer and leaves the work that depends on it. A question put off keeps an unfinished reply
  while the thread stays open. Select **Show** to go on typing. Switching threads or restarting clears the reply.
- An answered question shows your answer on the card. **Answer queued for the
  main agent** means the reply still awaits delivery to the coordinator.
- In the work card, a task and its workers share one row. Open the row for the workers.
- Open a waiting worker to see its question. Expand a finished worker to check its model and report.
- When a task has an ID, the work overview counts it once across retries. A failed
  attempt stays red until another worker takes over or the lead updates that task
  to in progress or completed. If the written status is already the same, the lead
  can set `takeOverFrom` to the failed worker ID in `write_task_list`.
  Stopped attempts are neutral. Dependent tasks wait
  for completion. Open **Previous attempts** to inspect reports, files and transcripts.
- Without task IDs, Harness tracks explicit retries. It treats workers that happen
  to share a title or a group as independent steps.
- Search the sidebar for a thread, folder, model or worker. From three letters it also looks
  through the messages of threads that are not archived. While workers run,
  **Compare active files** lists potential overlaps and links to the affected threads.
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
  same Git repository then gets its own copy under `~/.harness/thread-worktrees`. The
  copy of an archived thread goes the next time Harness starts, when it has no uncommitted
  files and its commit is on a branch. Folder decisions and `.harness/settings.json` come from the original folder.
- Pause before editing files yourself. When resuming, describe what changed. The agent gets
  pending instructions with the request to recheck the files.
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
Accepting a send means the desktop has taken responsibility for it. The first sign of work
from the agent acknowledges a prompt. In-turn delivery needs an explicit injection receipt.
If Harness closes before that, the message may already have reached the agent. The thread
says so and offers **Send again**, **Edit first** and **Remove**. Nothing is sent by itself.

When a turn breaks off, the thread says why and has one button to go on:

- Harness closed: **Continue**. What the agent had written is still there, up to the last two
  seconds. A permission it waited for is gone, and it asks again if it still needs it. If a
  message was waiting, **Send now** goes on with that one instead.
- The agent stopped or lost the network: **Continue** if it had begun, else **Try again**.

If another thread is using this checkout or all slots are occupied, a follow-up
waits in its original thread. A clock marks the queue. Harness sends it when
the checkout and a slot are free. Use **Edit** or **Remove** to take it back.
After restarting Harness, review waiting messages before sending them.

An agent can go on after it has answered, for example when a command it left
running finishes. Its steps and its new answer appear in the thread as they
happen, before anything you write next.

## Finding recent threads

Within each sidebar section, pinned threads come first. The rest follow your
last message, newest first. Sending a follow-up moves the thread immediately,
even when the message waits in a queue. Replies, tool calls and background
work leave that order alone. Older conversations use their recorded user
messages or the thread creation time if no message was recorded.

- **Waiting for you** comes first, with your open questions.
- **Failed** has the turns that failed, were interrupted or are blocked.
- **Finished since last time** has the replies you have not read. A thread you open there stays
  until you open another.
- **In progress** includes queued messages and active agents. A thread stays
  here while workers or provider helpers are running, even if the lead replied.
  You can message the lead while it is idle.
- **Paused** keeps suspended work visible until you resume it.
- **Recent** keeps answered conversations open.
  After a day without a message or new activity, read threads fold into
  **Earlier**. Pinned threads and the current conversation stay visible.
- **Done** is yours to choose. Open the thread menu and select **Mark as done**.
  Select **Reopen** or send a new message to continue. **Archive** removes the
  thread from the sidebar. Choose **Undo** in the notice to bring it back.

## Model, effort and permissions

Under the message field, open the model, effort or permissions menu to change that setting.
Effort appears when the provider offers levels. A new thread starts with your last choices.
**Full** applies to one thread only. The next thread uses your default permissions again.
Changing the default under **Settings → Permissions** also resets the remembered choice.

## Changes, evidence and background work

In a wide window **Details** is open from the start. Close it and it stays closed, in this thread and the
next. It shows the workers, the plan and the changed files. A **Checks** row appears when
you have used `/proof` and the run has recorded claims, or when a recorded check has failed or is
blocked. The button is there only when one of them has something to show. The three dots in the
thread's header hold the rest: its pull requests and issues, its folder, the preview, search in the
thread, running it again, and the summary when the thread has recorded one.

Between turns, the line under the last reply counts background commands and agents separately.
Background commands such as development servers do not count as plan steps.

## Archived threads and disk use

**Settings → Storage** starts with how
much disk space can be freed. **Free up space** removes what
can be made again: the working copies of archived threads when Git has everything in them, ignored
`target` and `node_modules` folders in archived copies that have changes, and provider versions that
no provider runs or can go back to. Conversations and unsaved work stay. Provider versions wait until
no thread is running.

**Working copies** lists each parallel copy with its size. Open the thread of a copy in use. For a copy
with changes, **Show changes** lists its uncommitted files and the commits that are on no branch.
Removing such a copy, or one that Git cannot read, asks first. An archived thread whose copy is gone
can still be read.

Harness gives a copy a name that ends in `.removing` before it deletes it. If the delete is
interrupted, the next start finishes it. Reasons why a copy could not be removed then are in the log.

Restore an archived thread, or delete it for good. Deleting removes the conversation, its rendered
results and its working copies. A thread without a folder of yours also loses the folder it worked in. Your
own files stay, and so do attachments in `~/.harness/media` and parallel copies with changes.

## Backup

**Settings → Storage → Backup** saves your Harness data as one zip file, and imports it on another
computer or after a disk failure. Both work only on the computer, not on a phone.

**The file is not encrypted.** It holds your conversations, and `settings.json` may hold passwords and
keys in the variables and headers of MCP servers. Keep it where only you can read it.

| In the backup | Not in the backup |
| --- | --- |
| Conversations, with messages that wait | The folders threads work in |
| Attachments and rendered results | Working copies, and the files of threads without a folder |
| `settings.json`, `theme.json` and preferences | Provider sign-ins and `providers.json` |
| Skills and the packages they came in | Paired phones (`remote.json`) |
| Schedules, and projects with their repositories, files and memory | Watched pull requests, and drafts you have not sent |
| Folder decisions | Token use (`token-use`), logs, check output, the settings log and undo |
| | Provider versions, the Agent OS copy, locks and anything else in the folder |

Before you save, Harness lists working copies with changes that exist only there, and folders of
threads without a folder. Threads can keep running during an export. Each conversation is saved up to
its last whole line. The file gets its name only when it is complete. What cannot be read is
left out and listed.

An import first unpacks and checks the whole file in a folder of its own. It refuses files that
Harness did not write, damaged files and backups from a newer format. You then see what the backup
would bring. Nothing changes until you choose **Import**, and no thread may be working then.

- What is missing here is added. A conversation that is here already always stays as it is.
- Where settings, preferences, schedules or skills differ, this computer's stay unless you choose the
  backup's. Replaced files are copied to `~/.harness/before-import` first.
- Schedules arrive switched off. A project's agent waits until you write in its chat.
- Command permissions, MCP servers, the default trust and other settings that decide what agents may do
  or what starts are listed with both values. They change only if you tick that you have read them.
- Approvals of a folder's MCP servers are never imported.
- An imported thread never does more without asking than a new thread here.

If an import is interrupted, your old data is still there. Import the same backup again to finish.

A thread whose folder is not on the new computer opens for reading and says so. Put the folder
at the same path to continue it. The agent then starts a new session that reads the conversation.
Folder decisions belong to the folder's path, so they too need the folder at the same path.

Import only backups you made yourself. Conversations, skills and preferences guide your agents.

## When something goes wrong

A failed start shows a notice at the top of the window. **Copy diagnostics** copies the version,
the problems and the end of the log. The path to your home folder is replaced by `~`, but read the
text before you paste it in public. **Open logs** opens `~/.harness/logs`.

If `settings.json` cannot be read, Harness uses the last settings that loaded, and the notice says
so. Without any, it starts with defaults and asks before every change.

Only one window of Harness runs per account. Starting it again brings the open window forward. Set
`HARNESS_HOME` to run a separate profile beside it.

## Command permissions

Open **Settings → Permissions** and keep the thread in **Auto**. For example,
set **GitHub issues** to **Allow** to let the main agent label and comment on
issues without stopping for approval. Leave **Merge**, **Force push** and
**Destructive deletes** on **Ask** to keep those decisions separate. Deleting
a GitHub issue belongs to Destructive deletes. Deleting a GitHub release does too.

Choices save immediately in all folders and apply from the next turn. Use
the arrow beside a changed row to restore its earlier default. The Settings
history also lets you undo a change. Only you can set these choices. A folder
file or an agent's settings tool cannot override them.

- **Allow** lets the matching command through in Auto.
- **Ask** prompts once for the command in Auto.
- **Refuse** blocks the command without a prompt at every trust level.

When a command includes several recognized actions, Refuse wins, then Ask.
**Ask me** asks before every other command and change, and before any tool
Harness does not recognise. **Full** skips confirmations and keeps explicit
denials. Harness's own files, such as its settings, still ask at every level. Worker restrictions still apply.

An unchanged row follows the existing confirmation patterns. A mixed row
means those patterns cover only some actions in that category. Additional
custom patterns can still ask in Auto, even for an allowed category.

Harness reads each shell command the way the shell would, so quotes, full
paths, `sh -c` and other spellings of the same command match the same rule.
It covers commands submitted by a provider and those behind named checks. It cannot see inside every script, alias or provider
tool. Providers can also request approval separately.

## Review a result

Select the green and red line counts under a reply to see its recorded edits, even after
the files have changed again. Expand a file to read its patch.

For comments or a merge, choose **Review working copy** there or **Changes** in the work panel.
This view reads the current project folder. Its files can differ from the saved reply.

1. Open a file. Choose the number beside a line to comment on it, or comment on the whole file or
   the whole change. Choose **Mark read** to go on to the next unread file.
2. **Send** gives the agent all comments as one message.
3. When the agent is done, files it has changed say **Changed since you read it** and show only what
   is new. **Show the whole change** shows the rest.
4. When the pull request holds exactly the files on the screen, **Merge…** asks once more and then merges it. Otherwise
   you can ask the agent to create the pull request or push what is missing.

Comments and read marks stay on the device you review from until the merge. A thread with its own
working copy is compared with where its branch left the main branch, other threads with where the
work started. A file you have marked as read is saved in Git's object store, outside every branch.
Git may clear it after some weeks, and then the whole change is shown again.

Open Verification for checks and evidence,
Review for reviewer reports and Decisions for recorded choices. Ask for checks
or an independent review when useful. Historical evidence and decisions may
appear in older threads. There is no mandatory review cycle in a new conversation.

## Look and notifications

**Settings → General** starts with theme, text size, density and notifications, then your
preferences for how work is split. The first
three apply at once and stay on this computer. On Windows you can answer an ordinary question
from its notification. A permission or a plan opens in the thread, where you see all of it. A
[phone](phone.md#notifications) can get notifications too. The rest of the settings file and its history
are under **Advanced**, in groups by what they are for. Your own command rules are under
**Permissions**. Technical values, such as time limits and page sizes, show only once you have changed
them. All of them can still be set in `~/.harness/settings.json`, or by asking an agent.

## Watch a provider's limit

Harness reads the chosen provider's own account limits, at most every 15 minutes while a
composer is open. From 70 % used, a line over the composer says how much is left and when the
limit starts over. From 90 % it warns and offers another provider that has room. The warning
never stops a message. Providers that report no usage show nothing.

With a message written, the warning also offers to send it a minute after the limit starts over,
for example **Send 18:35**. If several limits are nearly used, it waits for the last of them. The
message stays in the thread, where you can choose **Send now**, **Edit** or remove it. This works
in an idle thread and for a new one. More messages you send there line up behind it. Harness has
to be open and the computer awake. If you quit Harness first, the message is kept but you send
it yourself. An update also waits until the message has gone.

## See what your threads used

**Settings → Providers** shows the tokens Harness used today and in the last 7 days, today
included, for each provider and model, under the provider's **Details**. Below are the threads that used the most. Choose one to
open it. Days start at midnight where you are.

Each time a provider answers a prompt, Harness writes one line with the provider, model, role,
thread and tokens. Workers count towards their thread. The numbers cover one turn each, never the
whole session or how full the context is. They leave out:

- input that the provider reads from or writes to its cache, so **in** can look small
- helpers that Claude or Codex start themselves, and what an agent does after its answer
- turns that end with an error
- connection tests and Hands-free

Gemini does not tell Harness how many tokens a turn uses, and the page says so. It also says when
turns are left out because an adapter does not make clear whether its numbers are for one turn. That
is so for adapters of your own and for old versions: Codex before 2.3 and Claude before 0.30.

The lines are in `~/.harness/token-use`, one file per day in UTC, and stay for 90 days. They stay when
you delete a thread. The page then shows it as a deleted thread, without its title.

## Change parallel limits while working

In **Settings → General → Advanced**, set **Threads at the same time** (default 3) for active threads or
**Workers at the same time** (default 4) for Harness workers shared across threads.
Saving or undoing a limit wakes the corresponding local queue. A lower limit lets
current work finish. A folder's worker limit or an occupied checkout can still
make a message wait. Provider-internal tasks use their provider's limits.

On Windows, closing the main window during work normally hides it in the tray.
Restart to update waits for you to finish or stop active work and try again.
After a forced exit, review interrupted work and waiting messages before sending.

## Try and annotate a page

Choose **Preview** under the three dots at the top of a thread. Choose an HTML attachment or inline page,
or enter a local HTTP(S) server on localhost or 127.0.0.1. The server must permit
sandboxed framing. **Other pages** brings the list back. Pick a viewport or expand the
panel. The **⋯** button holds **Snapshot**, **Record**, **Fit** and a size of your own. Interact runs the page. Inspect blocks input and lets you click a control
or drag a rectangle. Edit the numbered notes and send them together.

HTML results include a small inspection script. A local development page can
also load [the inspection script](../apps/desktop/src-tauri/src/preview-bridge.js)
for the duration of a test. It reports known control roles and their bounds,
error counts and available HTTP error codes. No page text, input values, URLs,
headers or console messages are copied by this script. Diagnostic counts are
optional. Harness no longer forwards raw console output from inline results or
older thread history to the agent on the next message. A reported control is a visual hint. No source file is inferred.

Use **Snapshot** before adding notes to freeze the current view. In the system
picker select this Harness window. Keep the whole preview visible. The two
temporary coloured bars identify the preview within the window. Only their
interior is retained. Review each crop and tick **Attach crop** for the ones you
want to share. Check the content for sensitive information before sending.
This requires a webview that supports sharing a single window. Visual notes
without images work without capture permission.

Changing viewport, reloading or returning to Interact invalidates live notes.
The inspection script also detects DOM changes during annotation. On other
pages, including those drawn on canvas, live changes may go undetected. Use a
snapshot for a precise reference. Opening another target clears the current notes.

## Compare versions and share interactions

* **A window on this computer** opens the system picker. Choose one application window. Use the
  original app to interact. **Inspect** freezes its visible pixels for region
  comments. Harness follows size changes in the live view. A frozen image
  keeps its capture size. **Stop sharing** ends access and leaves the frozen
  image available. If the window closes, pick again to reconnect. The system
  picker prevents Harness from identifying native controls or source files.
  Selecting Harness itself can create a mirror effect. Use **Snapshot** for
  its embedded previews.
* Choose **Keep** on a snapshot. Change the page or open another thread,
  capture again and choose **Compare**. Each side shows a frozen view with a
  thread title and a capture ID. Match viewport sizes before capture. The
  IDs describe views, not repository commits. Mark either side independently.
  For a different thread, choose **Use as a reference in this thread** first.
  Feedback goes to the open thread. Snapshot comments carry no live diagnostics.
  Switching comparisons can discard unsent comments. Remove images with the
  trash icon. Up to eight snapshots (32 million pixels in total) stay in
  memory in this Harness window until removed or the app exits.
* In **Interact**, choose **Record** to capture up to 12 seconds of video
  without audio. For an embedded view, choose this Harness window and leave
  the preview visible. A desktop window uses the already selected stream.
  **Stop recording** opens review. Check for private details, then discard
  the clip or send it as a WebM attachment. The receiving agent needs a
  compatible video tool to interpret it. There is no automatic redaction of
  visible pixels. For sensitive screens, send only a text note.
* The webview and system must support single-window sharing. Recording
  additionally needs a WebM encoder. A lost preview boundary or a resize
  during recording can require a new take. Entering Compare ends window
  sharing. Desktop capture does not forward mouse or keyboard events.

## Agent memory on Windows

**Settings → Activity** sums private bytes for each running agent and its live child processes. The total also includes the Harness executable. A worker has its own row, and a nested process counts only at its nearest tracked agent. Children that exit, or start between two samples, can make a total incomplete.
