# agent-os-harness project policy

`CLAUDE.md` and `AGENTS.md` are identical so Codex and Claude Code get the same rules.

## Sources of truth

- `intents/<id>/intent.md`: who needs what and why.
- `intents/<id>/spec.md`: behavior, boundaries, decisions, ground truth.
- `intents/<id>/plan.md`: delivery units and dependencies. A unit's contract is its `###` section.
  Unit keys never change.

## Delivery

- One unit per branch `agent/<unit-key>-<slug>`, one pull request into `main`, body carries
  `Intent-Unit: <intent-id>/<unit-key>`. Keep the change inside the unit's boundaries.
- Before claiming a unit done, run its ground truth and the repository checks and paste the exact
  commands and results in the pull request.
- Repository checks: `pnpm --dir apps/desktop build` (the Tauri crate embeds the built UI, so
  run it before cargo), `pnpm --dir apps/desktop test`, `cargo fmt --check`,
  `cargo clippy --all-targets -- -D warnings`, `cargo test` (it also regenerates the UI's types in
  `apps/desktop/src/contracts`; commit them), `git diff --check`. CI runs them on Windows and
  Linux.
- Never commit secrets, agent logins, or anything from `~/.harness`.

## Code

- Rust stable for everything outside the UI. Harness itself starts no long-lived Node process;
  only provider adapters that require Node run, and only while a session uses them.
- Every type that crosses a boundary (UI, ledger, settings, MCP) lives in `crates/contracts`.
  The UI gets generated types from it and never derives state on its own.
- Provider-specific behavior stays behind ACP. A provider-specific adapter is added only when
  `harness probe` shows a check ACP cannot pass.
- Every tunable value is a setting, never a constant in code.
- Windows is the target: paths through `std::path`, no shell scripts in the core.
- Tests do not sleep, poll, or retry. Agents are faked with a scripted ACP agent in tests.
- Comments are rare and say why. Plain language in docs, commits and pull requests.
