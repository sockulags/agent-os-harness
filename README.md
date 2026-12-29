# Squad

Run Claude, Codex and Gemini coding agents side by side in one Windows app, with your own accounts.

![A thread in Harness, where the agent asks a question and proposes a plan](docs/screenshots/readme.png)

- **Several threads at once.** Each parallel thread in a Git repository gets its own working copy.
- **You decide.** Questions, plans and permissions wait in one place. Choose what agents may do
  without asking, such as pushing or commenting on issues.
- **Agents that work together.** Let one provider build and another review.
- **Work while you are away.** Start threads on a schedule, wake them when a pull request changes,
  and follow them [from your phone](docs/phone.md).
- **See the result.** Diagrams, pages, diffs and a preview you can annotate, beside the conversation.
- **Edit files together.** Write in them, and mark a place to say what should change.
- **Add what you need.** Work with code is the base. Under **Settings → Add-ons** you turn on Slides to
  make and present presentations, and Hands-free to talk to your agents while you work.

Threads, settings and logs stay in `~/.harness` on your computer. Your provider receives what you
send in a thread.

This app is independent of [GitHub Squad](https://github.com/github/squad), which also coordinates AI agents.
Windows still lists this installation as Harness. Keep using the same installer and update channel.
Projects, settings and conversations stay in `~/.harness`.

## Install

Download `Harness_<version>_x64-setup.exe` from the
[latest release](https://github.com/sockulags/agent-os-harness/releases/latest) and run it.
The installer has no Windows code signature, so SmartScreen may warn about an unknown publisher.
Installed apps update themselves and check the signature of each update.

You need

- 64-bit Windows with the WebView2 runtime, which the installer adds if it is missing
- [Git](https://git-scm.com/downloads/win) on PATH for projects
- [Node.js](https://nodejs.org) with npm on PATH for the Claude and Codex adapters
- An account with at least one of Claude, Codex or Gemini. Gemini also needs
  [Antigravity CLI](docs/thread.md#setting-up-gemini)

Then open **Settings → Providers** and choose **Test connection**.

## Learn more

- [Desktop guide](docs/thread.md)
- [Harness on your phone](docs/phone.md)
- [What changed in each version](CHANGELOG.md)
- [Report a security problem](SECURITY.md)
- [Build, verify and release Harness](docs/development.md)

## License

[MIT](LICENSE)
