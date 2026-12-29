# Developing Harness

## Build from source

Use Node 24, pnpm 10 and the Rust version in `rust-toolchain.toml`, which rustup installs by itself.

    pnpm --dir apps/desktop install --frozen-lockfile
    pnpm --dir apps/desktop tauri dev

`pnpm --dir apps/desktop dev` shows the interface in a browser with sample data. CI runs the
checks in [ci.yml](../.github/workflows/ci.yml).

## Add-ons

The base is work with code: threads, projects, agents, permissions, review, files and the phone.
Anything else is an add-on that comes with Squad and is off until the user turns it on. The base
never names one. `.github/policy.test.mjs` checks that.

- What an add-on brings to agents is an `Addon` in `crates/core/src/addons.rs`: its skill, its tools
  and what a thread says about them. Its code is in `crates/core/src/addons/<name>`.
- What it brings to the window is an `Addon` in `apps/desktop/src/addons/addon.ts`: its name, the
  files it shows, the ones it can open, and a panel beside the threads with its keys. Its code is in `apps/desktop/src/addons/<name>` and loads
  when it is first needed. List it in `ADDONS` in `useAddons.tsx`.
- What it asks of the app is in its `calls.ts`, listed in `addons/calls.ts`.
- Its switch is a field in `AddonsSettings` in `crates/contracts/src/settings.rs`. The settings page
  and the first start show every add-on in the list.

Add a field to `Addon` when an add-on needs a new place in the app, and let the base use that field.

## Verification

On Windows use Node 24 and install agent-video under %APPDATA%\npm with Playwright
and Chromium available. From the repository root run

    pnpm --dir apps/desktop install --frozen-lockfile --ignore-scripts

    node .agent-os/verify/check.mjs

This checks a browser preview. To see that nothing on a page moves by itself run

    node .agent-os/verify/layout.mjs

It opens each page with every answer held back, lets them arrive one at a time and names what
moved and which answer moved it. A name after the command checks only the pages that contain it.
Set `PLAYWRIGHT_ROOT` to a folder with Playwright when the repository has none. CI runs it too.
A new page belongs in its list. Give late content its room from the start, or let it lie over the
page.

Show every failure with `message()` from `apps/desktop/src/lib/utils.ts`, and an error text that
came as data with `plain()`. They turn system codes and the words of git, gh, npm and the agents
into what happened and what to do now. The rules are in `apps/desktop/src/lib/plain.ts`. The raw
text from a command in the app window goes to `logs/harness.log`.

For desktop recovery run

    pnpm --dir apps/desktop build
    cargo build --locked -p harness-desktop --features tauri/custom-protocol
    cargo build --locked -p harness-cli --bins
    node .agent-os/verify/native.mjs
    node .agent-os/verify/phone.mjs
    node .agent-os/verify/daily-work.mjs
    node .agent-os/verify/projects.mjs
    node .agent-os/verify/project-work.mjs
    node .agent-os/verify/files.mjs
    node .agent-os/verify/slides.mjs
    node .agent-os/verify/slide-files.mjs
    node .agent-os/verify/hands-free.mjs
    node .agent-os/verify/interruptions.mjs
    node .agent-os/verify/phone-work.mjs

`daily-work.mjs` answers questions, reviews twice and merges. `projects.mjs` lets a project's chat run
two repositories. `project-work.mjs` moves a thread in, gathers files, runs a schedule and reads the
summary after a time away. `files.mjs` edits a project file by hand, comments on it and takes in
what the agents change. `slides.mjs` turns Slides on, does the same on the slides of a presentation and presents it.
`slide-files.mjs` adds pictures, moves things, changes a chart, and goes to PowerPoint and PDF and back.
`hands-free.mjs` turns Hands-free on, says what to do, and checks what goes by itself and what waits for a yes. `interruptions.mjs` kills the app and
the agents and checks what each thread says. `phone-work.mjs` answers, reviews, starts a thread and runs a project
on an emulated iPhone. The App workflow runs them all on Windows for every change. All but `phone.mjs` also run on Linux with Xvfb, where
a browser stands in for the window. Set `PLAYWRIGHT_ROOT` to a folder with Playwright in it.

Inspect the restarted window and ledger.
The separate accounts helper sends real prompts and consumes provider quota. Keep its
output private.

## Releases and plans

- [Releasing Harness](releasing.md)
- [Field checks for daily work](phase-gates.md)
- The numbered requirements and unit contracts are in
  [intents/2026-12-harness](../intents/2026-12-harness): intent, spec and plan. The two historical
  U64 titles share one entry in [the unit registry](../intents/2026-12-harness/units.json).
