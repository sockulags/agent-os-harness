import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { statusText } from "./components/thread-status";
import type { ProviderUsage } from "./contracts/ProviderUsage";
import type { ThreadItem } from "./contracts/ThreadItem";
import type { ThreadRow } from "./contracts/ThreadRow";
import { display } from "./display";
import { SAMPLE_SETTINGS } from "./fixtures/sample-settings";
import { SAMPLE_ROWS } from "./fixtures/sample-sidebar";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";
import { turnFacts } from "./pages/TurnResult";
import { waitingCards } from "./pages/WaitingBar";

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  document.documentElement.classList.remove("dark");
});

const thread = { kind: "thread", id: SAMPLE_META.id } as const;
const card = (id: string, extra: object = {}): Extract<ThreadItem, { type: "card" }> => ({
  type: "card", id, question: `Question ${id}`, options: ["Address", "Contact"], answer: null, dismissed: false,
  at: SAMPLE_META.createdAt, recommended: null, steps: [], auto: false, ...extra,
});
const usage = (provider: string, usedPercent: number): ProviderUsage => {
  const now = Math.floor(Date.now() / 1000);
  return { provider, supported: true, problem: null, readAt: now, account: {
    plan: null, checkedAt: now, creditBalance: null, creditsUsed: null, extraSpend: null, billed: null,
    windows: [{ scope: null, minutes: 300, usedPercent, resetsAt: now + 3600 }],
  } };
};

describe("thread list", () => {
  const now = Date.parse("2026-12-10T12:00:00Z");
  const running: ThreadRow = { meta: SAMPLE_META, status: "running", questions: 0, lastActivity: "", older: false };

  it("says in words what a thread does and for how long", () => {
    expect(statusText(running, now)).toBe("Working");
    expect(statusText({ ...running, now: "wait_workers" }, now)).toBe("Waits for workers");
    expect(statusText({ ...running, now: "read_skill" }, now)).toBe("read skill");
    expect(statusText({ ...running, now: "pnpm test", turnStartedAt: "2026-12-10T11:55:30Z" }, now)).toBe("4 min · pnpm test");
    expect(statusText({ ...running, now: "pnpm test", steps: { done: 2, total: 5 }, turnStartedAt: "2026-12-10T10:45:00Z" }, now)).toBe("2 of 5 steps · 1 h 15 min");
    expect(statusText({ ...running, status: "waiting" }, now)).toBe("Waits for your answer");
    expect(statusText({ ...running, status: "idle" }, now)).toBeNull();
  });

  it("finds words said in a thread and shows them under its title", async () => {
    const searchThreads = vi.fn(async () => [{ id: "t9", excerpt: "…keep their colours in print…" }, { id: "gone", excerpt: "x" }]);
    render(<App api={api(SAMPLE_THREAD, { listThreads: async () => SAMPLE_ROWS, searchThreads })} />);
    await screen.findByRole("button", { name: "Add dark theme to the receipts" });
    fireEvent.change(screen.getByLabelText("Search threads"), { target: { value: "co" } });
    fireEvent.change(screen.getByLabelText("Search threads"), { target: { value: "Colours" } });
    const found = await screen.findByRole("region", { name: "Found in messages" });
    expect(searchThreads).toHaveBeenCalledExactlyOnceWith("colours");
    expect(within(found).getAllByRole("listitem")).toHaveLength(1);
    expect(found.textContent).toContain("keep their colours in print");
  });
});

describe("keyboard", () => {
  it("moves between threads, opens the search and lists the shortcuts", async () => {
    const threadView = vi.fn(async (id: string) => ({ ...SAMPLE_THREAD, meta: { ...SAMPLE_META, id } }));
    render(<App api={api(SAMPLE_THREAD, { listThreads: async () => SAMPLE_ROWS, threadView })} />);
    await screen.findByRole("button", { name: "Add dark theme to the receipts" });
    fireEvent.keyDown(window, { key: "ArrowDown", altKey: true });
    await waitFor(() => expect(threadView).toHaveBeenLastCalledWith("t1"));
    await screen.findByRole("heading", { name: SAMPLE_META.title });
    fireEvent.keyDown(window, { key: "ArrowDown", altKey: true });
    await waitFor(() => expect(threadView).toHaveBeenLastCalledWith("t2"));
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(document.activeElement).toBe(screen.getByLabelText("Search threads"));
    fireEvent.keyDown(window, { key: "/", ctrlKey: true, shiftKey: true });
    const list = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    expect(list.textContent).toContain("Next thread");
    fireEvent.keyDown(window, { key: "/", ctrlKey: true });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull());
  });

  it("answers an ordinary question from anywhere, but never a plan or a permission", async () => {
    const calls = api({ ...SAMPLE_THREAD, items: [
      card("allow", { options: ["Allow", "Refuse"] }), card("plan", { options: ["Run it"], steps: ["Build"] }), card("form"),
    ] });
    render(<App api={calls} initial={thread} />);
    await screen.findAllByRole("group", { name: "Question for you" });
    fireEvent.keyDown(screen.getByLabelText("Message"), { key: "1" });
    expect(calls.answerCard).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByLabelText("Message"), { key: "¡", code: "Digit1", altKey: true });
    expect(calls.answerCard).toHaveBeenCalledExactlyOnceWith(SAMPLE_META.id, "form", "Address");
    fireEvent.keyDown(document.body, { key: "2" });
    expect(calls.answerCard).toHaveBeenLastCalledWith(SAMPLE_META.id, "form", "Contact");
  });

  it("takes a key pressed the moment the question is drawn", async () => {
    const calls = api({ ...SAMPLE_THREAD, items: [card("form")] });
    const drawn = new Promise<void>((done) => {
      const observer = new MutationObserver(() => {
        if (!document.querySelector("[data-card]")) return;
        observer.disconnect();
        done();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    render(<App api={calls} initial={thread} />);
    await drawn;
    fireEvent.keyDown(document.body, { key: "1" });
    expect(calls.answerCard).toHaveBeenCalledExactlyOnceWith(SAMPLE_META.id, "form", "Address");
  });
});

describe("waiting decisions", () => {
  it("counts open questions in turns and workers", () => {
    const folded: ThreadItem = { type: "turn", summary: "", items: [card("b"), card("c", { answer: "x" })], seconds: null, inputTokens: 0, outputTokens: 0 };
    const worker = { ...SAMPLE_THREAD.workers[0]!, items: [card("w")] };
    expect(waitingCards({ items: [card("a"), folded], workers: [worker, { ...worker, previousAttempt: true }] })
      .map(({ card: { id }, index, worker }) => [id, index, worker])).toEqual([["a", 0, undefined], ["b", 1, undefined], ["w", -1, "w1"]]);
  });

  it("jumps to a question far up in the history", async () => {
    const said = Array.from({ length: 60 }, (_, index): ThreadItem => ({ type: "agent", text: `Reply ${index}`, media: [], diffs: [], at: "2026-12-11T00:00:00.000Z" }));
    render(<App api={api({ ...SAMPLE_THREAD, workers: [], items: [card("early"), ...said], historyPageSize: 10 })} initial={thread} />);
    const bar = await screen.findByRole("status", { name: "Waiting for you" });
    expect(bar.textContent).toContain("1 decision waiting");
    fireEvent.click(within(bar).getByRole("button", { name: "Show" }));
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Question for you" }));
  });

  it("opens the worker that asks", async () => {
    const workers = SAMPLE_THREAD.workers.map((worker) => worker.id === "w2" ? { ...worker, items: [card("w")] } : worker);
    render(<App api={api({ ...SAMPLE_THREAD, items: [], workers })} initial={thread} />);
    fireEvent.click(within(await screen.findByRole("status", { name: "Waiting for you" })).getByRole("button", { name: "Show" }));
    expect(await screen.findByRole("group", { name: "Question for you" })).toBeTruthy();
  });
});

describe("result line", () => {
  const diffs = [{ path: "a.ts", added: 1, removed: 0, hunks: [] }] as never;
  const said: ThreadItem = { type: "agent", text: "Done", media: [], diffs: [], at: SAMPLE_META.createdAt };
  const idle = { ...SAMPLE_THREAD, turnRunning: false, workers: [], subagents: [], plan: [], items: [said] };

  it("says nothing after an answer that changed nothing or while work goes on", () => {
    expect(turnFacts(idle)).toBeNull();
    expect(turnFacts({ ...idle, items: [{ ...said, diffs }], turnRunning: true })).toBeNull();
    expect(turnFacts({ ...idle, plan: [{ text: "Build", status: "pending" }] })).toBeNull();
  });

  it("names the files, the checks and the steps that are left", async () => {
    const view = { ...idle, items: [{ ...said, diffs }], run: { ...idle.run, verified: true },
      plan: [{ text: "Build", status: "completed" as const }, { text: "Test", status: "pending" as const }] };
    expect(turnFacts(view)).toMatchObject({ files: 1, left: 1, verified: true, unverified: false, failed: 0 });
    const calls = api({ ...view, items: [said] });
    render(<App api={calls} initial={thread} />);
    const line = await screen.findByRole("region", { name: "Result" });
    expect(line.textContent).toContain("Checks passed");
    expect(line.textContent).toContain("1 step left");
    fireEvent.click(within(line).getByRole("button", { name: "Continue" }));
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, expect.stringContaining("steps that are left"), []);
  });
});

describe("start page", () => {
  it("starts in a recent project with one press", async () => {
    render(<App api={api(SAMPLE_THREAD, { listThreads: async () => SAMPLE_ROWS })} />);
    const recent = await screen.findByRole("group", { name: "Recent projects" });
    expect(within(recent).getAllByRole("button").map((button) => button.textContent)).toEqual(["e-shop", "billing", "e-forms"]);
    fireEvent.click(within(recent).getByRole("button", { name: "e-forms" }));
    expect(await screen.findByRole("button", { name: "Project: e-forms" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Recent projects" })).toBeNull();
  });

  it("warns when the provider is nearly out and offers one that is not", async () => {
    const levels: Record<string, number> = { claude: 94, codex: 20 };
    render(<App api={api(SAMPLE_THREAD, { providerUsage: async () => [usage("claude", 94)], refreshProviderUsage: async (provider) => usage(provider, levels[provider] ?? 95) })} />);
    fireEvent.click(await screen.findByRole("radio", { name: "Claude" }));
    const notice = await screen.findByRole("status", { name: "Usage limit" });
    expect(notice.textContent).toContain("Claude has 6 % left (5-hour)");
    fireEvent.click(await within(notice).findByRole("button", { name: "Use Codex" }));
    expect(screen.getByRole("radio", { name: "Codex" }).getAttribute("aria-checked")).toBe("true");
    await waitFor(() => expect(screen.queryByRole("status", { name: "Usage limit" })).toBeNull());
  });
});

describe("general settings", () => {
  it("changes the look at once and keeps it", async () => {
    render(<App api={api(SAMPLE_THREAD, { settingsPage: async () => SAMPLE_SETTINGS })} initial={{ kind: "settings" }} />);
    const theme = await screen.findByRole("radiogroup", { name: "Theme" });
    fireEvent.click(within(theme).getByRole("radio", { name: "Dark" }));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Large" }));
    expect(document.documentElement.style.fontSize).toBe("112.5%");
    fireEvent.click(screen.getByRole("radio", { name: "Compact" }));
    expect(document.documentElement.style.getPropertyValue("--spacing")).toBe("0.22rem");
    expect([display("theme"), display("text"), display("density")]).toEqual(["dark", "large", "compact"]);
    fireEvent.click(within(theme).getByRole("radio", { name: "Light" }));
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("turns notifications off and shows why a change was refused", async () => {
    const changeSetting = vi.fn(async () => { throw new Error("The file is read-only"); });
    render(<App api={api(SAMPLE_THREAD, { settingsPage: async () => SAMPLE_SETTINGS, changeSetting })} initial={{ kind: "settings" }} />);
    const notify = await screen.findByRole("radiogroup", { name: "Notifications" });
    await act(async () => { fireEvent.click(within(notify).getByRole("radio", { name: "Off" })); });
    expect(changeSetting).toHaveBeenCalledWith("threads.notify", "false", "Changed in settings");
    expect(await screen.findByText("The file is read-only")).toBeTruthy();
  });
});
