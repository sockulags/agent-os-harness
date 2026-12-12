# agent-os-harness

A Windows desktop app that orchestrates coding agents with agent-os. You start a thread, with or
without a project, pick a main agent among Claude Code, Codex and Gemini (Antigravity), and the main
agent runs agent-os playbooks and delegates to workers. Every agent runs as its own installed CLI
with your own login; Harness talks to all of them over the Agent Client Protocol (ACP).

The [desktop guide](docs/thread.md) covers controls, routing and verification. The intent,
specification and delivery history live in `intents/2026-12-harness/`.

Stack: Tauri shell, Rust core in one process, React UI styled only through design tokens.
