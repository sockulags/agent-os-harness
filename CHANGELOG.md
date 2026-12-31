# Changelog

What changed for the person using Squad, newest first. The app shows this file under
**Settings → General → What's new**, and each release uses its section as release notes.

## Unreleased

## 0.26.0 · 2026-12-31

- Dictate directly in chat with the microphone or `Ctrl+D`. It is now on from the start and no longer needs Referat. Choose Swedish or English the first time and change it later under **Settings → General → Dictation**. Text in italics updates as you speak. Open the book beside the microphone to teach Squad project names and correct common mishearings. TinyASR runs locally after a one-time download per language.
- For better Swedish dictation, choose KB-Whisper under **Engine for Swedish**. Squad downloads the small model (145 MB) at first use. The large one needs an Nvidia graphics card and is installed from the same place (3.7 GB). Squad and Referat share it, so it is downloaded only once.

## 0.25.0 · 2026-12-31

- Mention something new in a project's thread, and its agent hands it over instead of taking it on. The
  project's agent gives it to a new thread, or to the one that owns such work, with your own words. The
  thread shows where it went, and you never have to leave it or say it twice.
- Dictate a message. Turn it on in **Settings → General → Dictation**, then press the microphone in the message field or `Ctrl+D` and talk. The words appear in the field while you speak, where the caret is, and you can go on typing. The sound stays on your computer. It needs Referat's dictation component.
- Choose what Squad is for you under **Settings → Add-ons**. Work with code is always there. Slides and Hands-free are the first add-ons, and when one is off neither you nor your agents see anything of it. Your files stay.
- Think aloud is now an add-on called Hands-free. What you ask for goes to the agent by itself after four seconds in threads set to **Auto** or **Full**, and a new thread starts in the project you name. Say `vänta` or press **Wait** to stop it. In threads set to **Ask me** you still say yes first.
- Hands-free also shows permissions, plans and several questions at once, so you can answer them without opening the thread. Permissions and plans always take a click, never your voice.
- If you already use Squad, Slides and Hands-free stay on. When you start Squad for the first time, you choose.

## 0.24.0 · 2026-12-29

- Open a project file beside the conversation and edit it there. Click a file name in a reply, press `Ctrl+P` or choose **Open a file** in the thread's menu. What you write is saved in the project's own file, and nothing else in it changes.
- Mark text in a file and choose **Comment** to say what should change. Send one comment at once, or collect several and send them together.
- Type `@` in a comment or a message to name an agent or a file. Work for `@Codex` goes to Codex.
- What an agent changes in an open file shows in place, also while you are writing. Keep or undo each change, or all of them.
- Edit a presentation beside the conversation. Ask for slides and click the file. Click anything on a slide to comment on it, double-click text to change it, and choose **Present** to show the slides over the whole screen. What an agent changes shows on its slide, with a look at how it was before.
- Slides can fade, push or glide into the next one, and bring things in one click at a time. Ask the agent for it.
- Move and size what is on a slide with the mouse, a finger or the arrow keys. Paste or drop pictures, video and sound where you want them.
- Charts on slides are made from numbers. Double-click one to change them, or paste cells from a spreadsheet.
- New slides look like Squad itself. Save a presentation as a style with a name, or ask the agent to, and use it for other slides in any project. See your slides in another style before you choose it.
- Write notes under each slide and see them in speaker view, with the next slide and the time, while the audience sees the slide.
- Press `O` to see all slides and drag them into another order.
- Export slides to PowerPoint, with text you can still change, or to PDF.
- Open a PowerPoint file as slides beside the conversation. The PowerPoint file stays as it is.

## 0.23.0 · 2026-12-29

- Agents can show a change as before and after, a course of events as steps, and options side by side, right in the reply. Drag to compare or step through. Pick an option to put it in your message.
- Agents can ask up to four questions on one card. Answer them one at a time, go back to change one, write your own answer or let the agent choose. All the answers go to the agent together. The card is the same in a thread, in a project and when a worker asks.
- **Answer later** now stands on questions in place of **Decide later**. The agent goes on with what does not depend on your answer and does not guess it.

## 0.22.1 · 2026-12-28

- Manage roles in project settings. Squad can choose a role automatically, and queued tasks keep the roles they had when you sent them.
- Press Tab on desktop or Space on mobile to turn a suggested follow-up into an editable draft.
- Project chat highlights replies outside the current view and hides internal feedback markers in older and newer messages.
- Project threads can now verify standing merge approvals for the same project. Later restrictions still apply.

## 0.22.0 · 2026-12-27

- Verified instructions can follow assigned project threads across restarts. Individual restrictions still apply.
- Project chat leaves more space for messages when the phone keyboard opens.
- Choose project roles for a task, give each a name and animal, and follow their threads from project chat. Save a team for the project or adjust it for one message.
- Reply to a project thread in place or add a follow-up and choose the thread when needed.
- Harness is now Squad. Look for the whale on your desktop and phone. Your projects and settings stay where they are.

## 0.21.8 · 2026-12-27

- A thread can now verify what you wrote in project chat when you approve work or lift a pause. This helps it avoid asking you twice.
- Answered questions stay with the project chat messages that raised them, even after you reopen the chat.

## 0.21.7 · 2026-12-27

- On phones, project chats and their threads now use a solid menu background above the conversation.
- The message field asks the browser to skip contact autofill.

## 0.21.6 · 2026-12-27

- Harness checks large sets of edits in fewer Git calls and keeps files you changed yourself.
  On Windows, you can undo edits to thousands of files even when their names exceed the command line limit.
- With hundreds of threads, the thread list shows sooner after Harness starts. It reads only the
  conversations that changed since last time.
- While an agent works, a phone downloads only the threads that changed, instead of the whole thread
  list at every step. With many threads this saves most of the data.
- Long threads open much faster on a phone with a slow connection. Harness sends the newest messages
  first and brings older ones when you scroll up, search the thread or open a worker's steps.

## 0.21.5 · 2026-12-27

- Select the added and removed line counts under a reply to see its saved edits, even after
  the working copy has changed. You can still review the current working copy separately.
- Reasoning now shows formatted text. Expand a group of tool calls to see the commands.
  Failed calls stay visible in the summary.
- Harness on your phone uses almost no data while nothing happens. Before, an open page downloaded
  the thread list and the open thread again about every 30 seconds. A phone that falls behind during
  busy work now catches up at once.
- The thread list keeps up when long threads are running. Each new step reads only what was added
  instead of the whole history.
- With a thread open on the computer and a phone at once, each now receives only what changed. Before,
  every step of a turn sent the whole conversation again to both, which was slow on mobile data.
- **Find in thread** opens at once and jumps between matches without a pause, also in a thread with
  thousands of messages. The names of buttons, such as Copy, are no longer among the matches.

## 0.21.4 · 2026-12-27

- Scan a fresh QR code inside Harness on your phone if the Home Screen app opens without a pairing code or the previous code has expired.
- Searching the sidebar for words in your threads answers much sooner, most of all with a long
  history. It finds the same threads as before.

## 0.21.3 · 2026-12-27

- Archived copies keep ignored files like .env outside target and node_modules. When removing a
  copy by hand, wait for the review of local changes before confirming.
- Backups report unreadable folders. Recovery protects thread details, history and unfinished replies
  when a file is damaged or a reply starts like an earlier one.
- Keep new review comments typed while sending. Asking for an update now waits for the message to
  go through, and sending a waiting message again respects busy folders and parallel thread limits.

## 0.21.2 · 2026-12-26

- On your first visit, test a provider connection and choose a first task. The message box shows
  the agent’s permissions and explains when to choose a folder.
- Fold groups in the thread list, follow the current step in a thread, and open keyboard shortcuts
  beside Search. Narrow windows give the thread title its own line.
- Try an example from **Settings → Skills** in a new thread with **Ask me** permissions.
- **Settings → Activity** shows the last 60 memory and CPU samples collected while the page was open.
- Keyboard users can scroll code blocks, and more controls use the same names on screen and in
  assistive tools.

## 0.21.1 · 2026-12-26

- Less to read everywhere. Dates, counts and explanations that said nothing at the moment are gone, and
  the settings pages are shorter.
- A thread that waits shows its question in the lists, and one that stopped shows why.
- Everything at the top of a thread is in one menu, **⋯**: pull requests, the folder, the preview,
  search, the summary and running it again.
- Beside a project's chat are its threads and files. **Repositories**, **Schedules** and **Memory**
  open the page where all of it can be changed.
- **While you were away** no longer repeats what waits for you. The question itself stands under it.
- A thread's folded lines say what the agent did in plain words, not the names of Harness's own tools.
- The start page is only for starting something new. A question stands in its own thread, or in its
  project when the thread belongs to one. The sidebar shows which threads and projects wait and what
  they ask, and **Go through 3 questions** asks them one at a time, whole plans and permissions included.
- **Finished since last time** in the sidebar has the replies you have not read yet.
- Model, effort and permissions are one button and one menu. A new thread starts with what you picked
  last, except **Full**, which counts for one thread only.
- A project shows the open pull requests in all its repositories, and what holds each of them.
- In a wide window a thread's **Details** are open from the start, until you close them.
- A permission's button says what happens, such as **Force push once**, and is red when it cannot be
  undone. A plan has **Approve and start** and **Reject and stop**, and
  a step says when its provider has almost nothing left. A button under them, such as
  **Use Claude for steps 2 and 3**, asks for the same plan with another one.
- Before a force push, the question names the commits that disappear and who made them.
- A question of leave says when checks or other agents are not done, and **Finish the
  checks first** makes the agent wait for them.
- With one open question, the message field answers it. You can send the text to the agent instead.
- **Decide later** puts a question off. It then waits under **For later** in the sidebar and is no longer
  counted or amber. **Go on without** closes it, and says what the agent does then.
- While a question is open, the thread no longer says **Working**.
- Messages that wait for their turn are short rows above the composer, and Stop stands beside Send. While a
  question is open, the thread's menu has **Stop**.
- When a turn fails, the thread says why, what is kept, and offers **Try again** or another provider.
- A pull request with failed checks has **Ask the agent to fix it**, and **Watch this pull request** is a switch.
- What failed has a group of its own in the sidebar, and a thread keeps its height when you open it.
- A review has the written code first and opens on the first file that you have not read.
- In **Go through 3 questions** a pressed answer can be taken back for five seconds with **Undo**.
- What you answered stands in the project's chat, in the words of the button you pressed.
- The list of models says which providers have little left.
- **Review** is one page with what the agent says, its decisions and the files. **Checks** starts with what
  you should look at yourself.
- **Merge…** and what removes files ask once more, and say what is merged or lost.
- Pinned threads come first under **Recent**, and **Archive** is in a thread's menu.
- A thread that cannot be opened says so in its own place, with **Try again**.
- The smallest text is larger and easier to read, and times use the 24-hour clock.
- A provider that Harness does not start for safety is marked in red under **Settings → Providers**.
- The first start gives examples of what to ask for.
- The list of keyboard shortcuts opens from **Settings → General**, or with Ctrl+/.
- The ring for the agent's context shows when it is half full.
- On the phone, the time and buttons under a message show when you tap it.
- Under **Settings → Providers**, tokens, tests and the adapter are under **Details**.
- **Settings → Activity** shows what runs now. **Settings → Storage** has the backup and what can be freed,
  and asks before it removes anything.
- Usage limits say how much is left, not how much is used.
- A new project can start with a repository.
- The question about a command no longer says which setting made Harness ask, and a finished turn says
  how long it took. The tokens are in its tooltip.
- In a project's thread, what the chat asked for no longer looks like something you wrote.
- Thread titles have the whole row in the sidebar. The folder is in the tooltip.
- Under **Settings → Automation**, choose **Edit** to change or delete a schedule, or select a pull request to open its thread.
- An agent in a project changes a line in memory by its words, so it never hits another line by
  mistake. It cannot change or remove lines you wrote.
- When a project's chat cannot hear from its threads, each thread notifies you itself.
- A project's chat hears when Harness closed in the middle of a thread's first turn.
- A project's chat cannot write to a thread with more trust than its own. In Auto it asks you before
  it changes files outside the project's own folder.
- Schedules that a project's agent made count among the 20 turns it takes without you, and wait when
  they are used up.
- A thread that a project's chat starts is told that the task comes from the chat and not from you.
- On a phone, menus and a thread's details come up from the bottom of the screen, and small buttons are
  easier to hit.
- **Pull requests and issues** lists your folders, not your threads, and
  says how many are open in each and how many failed.
- A thread's folder has its checks, instructions and memory first. Who does what and the restore points
  are folded away.
- Search in the sidebar marks the words you look for.
- News from a project's threads is one row for each thread, and a row opens its thread.
- When another copy of Harness is running, the message says so and what to do.
- A schedule that did not run says why: Harness was closed, or what it waited for.
- Yellow means only that something waits for you, and red that something failed or cannot be undone.

## 0.21.0 · 2026-12-25

- For larger work, a project's agent first writes a plan in the project's folder and points each thread
  to it. Every thread is told which files the folder has.
- A project's agent sends a follow-up to the thread that did the work, also a finished one, and starts a
  thread only for new work. It talks unclear or large work through with you first.

## 0.20.0 · 2026-12-25

- **Overview** in a project shows all it has on one page: what is in memory and who saved it, every
  file, the repositories, the schedules and the exact words its agent is told. Read, change or remove
  them there.
- A project's agent saves rules, decisions and facts to memory by itself, without being asked.
- A project's agent can make, change and remove schedules. One that it made is marked, both in the
  list and in the chat when it runs.
- Files can be removed from a project. One in the project's own folder is deleted. One in a
  repository only leaves the list.
- On the phone, everything under the text you write keeps to one row, with the send button last. The
  field is lower, so more of the thread shows.

## 0.19.0 · 2026-12-25

- Projects on the phone. New thread shows each project and what it is at. A question from any of the
  project's threads shows in the chat, and you answer it there. You get one notification when the
  last thread is done, not one for each. Questions and problems notify at once.
- A question from a thread in a project can be answered in the thread or in the project's chat, and
  so can a permission.
- One summary meets you in a project's chat when you have been away: what waits for you, what is done
  and what still works.
- Move a thread into a project, or out of it, from the thread's menu.
- A project gathers the images, videos and documents of all its threads, and files you add yourself.
- A project can have schedules that write to its chat, such as a look at the open pull requests every
  morning.
- A backup includes projects, with their repositories, files and memory.

## 0.18.0 · 2026-12-25

- Projects. Talk with one agent about work that takes many threads or several repositories. It starts
  a thread for each piece of work, adds the repositories it needs, and tells you when something is
  done or waits for you. The threads, repositories and shared memory show beside the chat. Threads
  outside a project work as before.
- What a thread works in is now called its folder, since a project is something more.

## 0.17.0 · 2026-12-24

- If Harness closes, the computer restarts, the agent stops or the network goes away in the middle
  of a turn, the thread says what happened and has one button to go on. What the agent had written
  stays, and a task that had begun is continued instead of sent again.
- After an agent's program had stopped, the next message failed too. Harness now starts it again.
- Two agents that started at the same moment in one project could fail to start. They now wait for
  each other.
- A disk that ran full while a thread was saved could make that thread unreadable. It no longer does.
- On the phone, New thread shows what goes on now, and the thread list's button shows how many
  threads wait for you. Buttons and rows are larger, the top of a thread takes less room, and tapping
  a line in a review comments on it.
- On the phone, Enter makes a new line. The button sends. The page no longer zooms in when you write.
- In **Ask me**, saying yes to a file change is enough. The same change is no longer asked about twice.
- While you review, Harness says if the agent waits for your answer. **Refresh** also reads the pull
  request again, and a file added to Git at that moment no longer disappears from the list.

## 0.16.0 · 2026-12-23

- Review a thread's changes without leaving the app. Read them file by file, comment on a line, a
  file or the whole change, and send all comments to the agent as one round. The next round shows
  only what is new since you read it. When it is right, merge the pull request from the same place.
- When an agent needs your approval, the question shows the whole command, says in plain words what
  it does and whether it can be undone, and tells you which rule made Harness ask. It looks the same
  on the phone.
- **Settings → General → Advanced** is grouped by what the settings are for, with clearer names.
  Technical values show only if you have changed them, and all of them still work in
  `settings.json`. Your own command rules are now under **Permissions**.
- The app uses one word for each thing. A thread's own copy of a project is always a working copy,
  and **Deny** is now **Refuse** everywhere.

## 0.15.0 · 2026-12-23

- Pages stay still while they load. Notices, limits, images and figures have their place from the
  start or lie over the page, so what you are about to click does not move.
- Errors say what happened and what to do now, also when they come from Windows, Git, GitHub CLI,
  npm or an agent. The original text is in the log.
- A thread whose folder Harness may not open no longer says that the folder is not on this
  computer. The line goes away by itself when the folder works again.

## 0.14.0 · 2026-12-23

- See what changed in each version under **Settings → General → What's new**.
- Get a notification on your phone when a thread needs an answer, hits a problem or finishes. Turn
  it on under **Settings → Notifications** on the phone.
- The Providers page says what each check means and what to do when one fails.
- Advanced settings have menus, switches and limits instead of free text.
- Dictation in Think aloud is marked as experimental.
- See what a downloaded update changes before you restart.
- See the tokens your threads used today and in the last 7 days, per provider and model, and which
  threads used the most, under **Settings → Providers**.
- Back up conversations, settings, skills, schedules and attachments to one file, and import it on
  another computer, under **Settings → System → Backup**. The file is not encrypted.
- A regular expression that is not valid is refused when you save it.

## 0.13.0 · 2026-12-23

- Use Harness from your phone. **Settings → Phone** pairs a phone through your own Tailscale network.
- Think aloud. Press `Ctrl+J` to talk or type while you work, collect notes, prepare drafts and
  answer open questions. Dictation is experimental and needs Referat's dictation component.
- Removed the optional CrabOS integration.

## 0.12.6 · 2026-12-23

- Fixed answers that stopped after a few characters and showed the rest much later.
- Fixed a pale area that could stay behind the glass window.

## 0.12.5 · 2026-12-22

- Copy a visual as a picture, and zoom it in its own window.
- **Settings → System** counts all the memory an agent uses, not only its launcher.

## 0.12.4 · 2026-12-22

- Updated dependencies.

## 0.12.3 · 2026-12-22

- Use a skill anywhere in a message by typing `/`.
- `/proof` checks the latest work and shows the evidence. Evidence no longer appears unasked.
- Settings has fewer pages.

## 0.12.2 · 2026-12-22

- Pick provider, model and reasoning in the composer.
- Near a provider's limit, choose to send a message when the limit starts over.
- Notifications no longer approve permissions or plans. You review those in the thread.
- A thread that runs beside another counts as the project it came from.

## 0.12.1 · 2026-12-22

- Ask an agent to continue when a pull request's checks pass.
- See what an agent does between turns. Commands Claude leaves running keep running.
- Free up disk space from Settings.

## 0.12.0 · 2026-12-22

- Start threads on a schedule, and let failed checks or comments on a pull request wake a thread.
- See each provider's account limits.
- Search the messages of your threads, answer questions with `Alt+1–9`, and see how far each thread
  has come in the list.
- A repository's settings can only make the command gate stricter, and its MCP servers wait for
  your approval.
- **Copy diagnostics** when something goes wrong.

Older versions are listed under [releases](https://github.com/sockulags/agent-os-harness/releases).
