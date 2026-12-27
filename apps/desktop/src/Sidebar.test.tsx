import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Api } from "./api";
import { StepSummary } from "./pages/StepSummary";
import { App } from "./App";
import { putOff } from "./lib/later";
import { previewApi } from "./preview";
import { SAMPLE_ROWS } from "./fixtures/sample-sidebar";
import { SAMPLE_CHOICES, SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";

function api(overrides: Partial<Api> = {}): Api {
  const fail = async () => {
    throw new Error("not in this test");
  };
  return {
    appVersion: async () => "1.2.3",
    windowShell: async () => ({ glass: false, customFrame: true }),
    probeMatrix: async () => null,
    themeOverride: async () => null,
    defaultTrust: async () => "standard",
    mainAgents: async () => SAMPLE_CHOICES,
    listThreads: async () => SAMPLE_ROWS,
    renameThread: async () => undefined,
    markThread: async () => undefined,
    pinThread: async () => undefined,
    archiveThread: async () => undefined,
    stopThread: async () => undefined,
    openThreadFolder: async () => undefined,
    threadView: async () => SAMPLE_THREAD,
    listFolders: async () => ({ folder: null, parent: null, folders: [] }),
    startThread: async () => "",
    sendMessage: async () => undefined,
    saveAttachment: vi.fn(async (file: File) => ({ path: `C:\\media\\${file.name}`, kind: "image" as const, bytes: file.size })),
    renderSrc: (id: string) => `render://localhost/${id}`,
    mediaSrc: (path: string) => `media://${path}`,
    previewHtml: vi.fn(async () => "preview-id"),
    openMedia: vi.fn(async () => undefined),
    revealMedia: vi.fn(async () => undefined),
    changeChoice: async () => undefined,
    stopTurn: async () => [],
    steerTurn: async () => undefined,
    unqueueMessage: async () => null,
    dismissCard: async () => undefined,
    stopWorker: async () => undefined,
    messageWorker: async () => undefined,
    restartWorker: async () => undefined,
    compactThread: async () => undefined,
    undoSetting: async () => undefined,
    answerCard: async () => undefined,
    preferences: async () => "",
    savePreferences: async () => undefined,
    settingsPage: fail,
    settingFields: async () => [],
    changeSetting: async () => undefined,
    undoSettingChange: async () => undefined,
    skills: async () => [{name:"bug-fix", description:"Bug fix"}, {name:"investigation",description:"Investigation"}].map(skill=>({...skill, id:skill.name, enabled:true, source:"Harness", draft:false, versions:1, github:null})),
    readSkill: async () => "",
    changeSkill: async () => undefined,
    resources: async () => ({ rows: [], sampleSeconds: 2 }),
    stopProcess: async () => undefined,
    runProbe: fail,
    onProbeProgress: () => () => undefined,
    onThreadChanged: () => () => undefined,
    onThreadLive: () => () => undefined,
    rerunThread: vi.fn(async () => "t-new"),
    switchMainAgent: async () => undefined,
    checkForUpdates: async () => null,
    updateReady: async () => null,
    restartToUpdate: async () => undefined,
    onUpdateReady: () => () => undefined,
    onOpenThread: () => () => undefined,
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  // A question that was put off stays so until Harness starts again.
  for (const { meta, decisions } of SAMPLE_ROWS) for (const { id } of decisions ?? []) putOff(meta.id, id, false);
});

const section = (name: string) => screen.getByRole("region", { name });
const titles = (name: string) =>
  within(section(name))
    .getAllByRole("listitem")
    .map((item) => item.querySelector("[aria-current]")?.getAttribute("aria-label"));

it("does not turn a command into a step above the conversation", () => {
  const view = { ...SAMPLE_THREAD, workers: [], subagents: [], graph: undefined, plan: [], turnRunning: true, now: "pnpm test export" };
  const { container } = render(<StepSummary view={view} />);
  expect(container.firstChild).toBeNull();
});

describe("sidebar (spec 61)", () => {
  it("keeps progress without echoing commands in running rows", async () => {
    render(<App api={api()} />);
    const running = await screen.findByRole("button", { name: SAMPLE_META.title });
    expect(running.title).not.toContain("pnpm vitest");
    expect(screen.getByText(/1\/3 steps/)).toBeTruthy();
    expect(screen.queryByText(/pnpm test export/)).toBeNull();
    expect(screen.queryByText(/pnpm vitest run src\/forms/)).toBeNull();
  });

  it("opens pending decisions directly without answering or losing the thread draft", async () => {
    const answerCard = vi.fn(async () => undefined);
    render(<App api={api({ answerCard })} />);
    fireEvent.click(await screen.findByRole("button", { name: SAMPLE_META.title }));
    const message = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.change(message, { target: { value: "Keep this draft" } });
    fireEvent.click(screen.getByRole("button", { name: /^(Go through \d+ questions|Answer 1 question)$/ }));
    const panel = within(await screen.findByRole("dialog", { name: "Waiting for you" }));
    expect(panel.getByRole("status").textContent).toBe("1 more after this.");
    expect(panel.getByText("Where should saved addresses appear?")).toBeTruthy();
    expect(panel.queryByRole("button", { name: "Approve and start" })).toBeNull();
    fireEvent.click(panel.getByRole("button", { name: "Decide later" }));
    // The whole plan is here, so it can be approved here.
    expect(panel.getByText("Migrate existing addresses to the saved address list.")).toBeTruthy();
    expect(panel.getByRole("button", { name: "Approve and start" })).toBeTruthy();
    expect(panel.queryByText("Where should saved addresses appear?")).toBeNull();
    fireEvent.click(panel.getByRole("button", { name: "Back" }));
    expect(panel.getByText("Where should saved addresses appear?")).toBeTruthy();
    fireEvent.click(panel.getByRole("button", { name: "Decide later" }));
    fireEvent.click(panel.getByRole("button", { name: "Decide later" }));
    // With nothing left to decide now, the window closes by itself.
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Waiting for you" })).toBeNull());
    expect(answerCard).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("Keep this draft")).toBeTruthy();
  });

  it("shows a shared contract and clears the warning after a fresh scan", async () => {
    const scan = vi.fn().mockResolvedValueOnce([{ path: "crates/contracts/src/lib.rs", contract: true, threads: [
      { id: "t1", title: "Build" }, { id: "t2", title: "Review" },
    ] }]).mockResolvedValue([]);
    render(<App api={api({ conflicts: scan, listThreads: async () => [{ ...SAMPLE_ROWS[0]!, activeWorkers: [{ id: "w", title: null, provider: "a", model: null, state: "running" }] }] })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Compare active files" }));
    const panel = within(await screen.findByRole("dialog", { name: "Files that several threads change" }));
    expect(await panel.findByText("Shared contract")).toBeTruthy();
    expect(panel.getByText("crates/contracts/src/lib.rs")).toBeTruthy();
    fireEvent.click(panel.getByRole("button", { name: "Compare again" }));
    await waitFor(() => expect(panel.queryByText("Shared contract")).toBeNull());
  });

  it("rescans when one of two builders in the same thread finishes", async () => {
    const listeners = new Set<(id: string) => void>();
    let ids = ["w1", "w2"];
    const client = api({
      listThreads: async () => [{
        meta: SAMPLE_META, status: "running", questions: 0, lastActivity: SAMPLE_META.createdAt, older: false,
        activeWorkers: ids.map(id => ({ id, title: null, provider: "codex", model: null, state: "running" })),
      }],
      conflicts: async () => ids.length === 2 ? [{
        contract: true, path: "shared.proto", threads: ids.map(id => ({ id: SAMPLE_META.id, title: "Build · " + id })),
      }] : [],
      onThreadChanged: listener => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    });
    render(<App api={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Compare active files" }));
    const panel = within(await screen.findByRole("dialog", { name: "Files that several threads change" }));
    expect(await panel.findByRole("button", { name: "Build · w1" })).toBeTruthy();
    expect(panel.getByRole("button", { name: "Build · w2" })).toBeTruthy();
    await act(async () => {
      ids = ["w2"];
      listeners.forEach(listener => listener(SAMPLE_META.id));
    });
    expect(await panel.findByText("No two threads change the same file")).toBeTruthy();
    expect(panel.queryByText("shared.proto")).toBeNull();
  });

  it("searches projects and older threads without loading transcripts", async () => {
    const threadView = vi.fn(async () => SAMPLE_THREAD);
    render(<App api={api({ threadView })} />);
    await screen.findByRole("region", { name: "Recent" });
    const search = screen.getByRole("searchbox", { name: "Search threads" });
    fireEvent.change(search, { target: { value: "e-shop" } });
    expect(screen.queryByRole("button", { name: SAMPLE_META.title })).toBeNull();
    expect(screen.getByRole("button", { name: "Cache the product images" })).toBeTruthy();
    expect(threadView).not.toHaveBeenCalled();
    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.getByRole("button", { name: SAMPLE_META.title })).toBeTruthy();
  });

  it("opens the preview migration plan in its own checkout thread", async () => {
    const view = await previewApi.threadView("t1");
    expect(view.meta.id).toBe("t1");
    expect(view.meta.title).toBe("Let customers save addresses at checkout");
    expect(view.items).toContainEqual(expect.objectContaining({
      type: "card", id: "c2", question: "Review the address migration plan before changes begin.",
      steps: expect.arrayContaining([expect.any(String)]), answer: null,
    }));
    render(<App api={api({ listThreads: previewApi.listThreads, threadView: previewApi.threadView })} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
    fireEvent.click(await screen.findByRole("button", { name: /^(Go through \d+ questions|Answer 1 question)$/ }));
    const panel = within(await screen.findByRole("dialog", { name: "Waiting for you" }));
    fireEvent.click(await panel.findByRole("button", { name: "Decide later" }));
    fireEvent.click(await panel.findByRole("button", { name: /^Let customers save addresses at checkout/ }));
    const plan = within(await screen.findByRole("group", { name: "Plan for you" }));
    expect(plan.getByText("Review the address migration plan before changes begin.")).toBeTruthy();
    expect(plan.getByRole("button", { name: "Approve and start" })).toBeTruthy();
  });

  it("answers only the intended thread when two decisions share a card ID", async () => {
    const decision = { id: "c1", question: "Which layout?", options: ["Compact", "Roomy"], recommended: "Compact", reviewInThread: false };
    const rows = ["orders", "billing"].map(id => ({
      meta: { ...SAMPLE_META, id, title: id }, status: "waiting" as const, lastActivity: SAMPLE_META.createdAt,
      questions: 1, older: false, decisions: [decision],
    }));
    const answerCard = vi.fn(async (_thread: string, _card: string, _answer: string) => undefined);
    render(<App api={api({ answerCard, listThreads: async () => rows.filter(row => row.meta.id !== answerCard.mock.calls[0]?.[0]) })} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
    fireEvent.click(await screen.findByRole("button", { name: /^(Go through \d+ questions|Answer 1 question)$/ }));
    const panel = within(await screen.findByRole("dialog", { name: "Waiting for you" }));
    fireEvent.click(await panel.findByRole("button", { name: "Decide later" }));
    const billing = within(await panel.findByRole("group", { name: "billing" }));
    expect(billing.getByText("Recommended")).toBeTruthy();
    expect(answerCard).not.toHaveBeenCalled();
    fireEvent.click(billing.getByRole("button", { name: /Compact/ }));
    // A slip can be taken back, and the agent has not heard of it.
    fireEvent.click(await panel.findByRole("button", { name: "Undo" }));
    fireEvent.click(within(await panel.findByRole("group", { name: "billing" })).getByRole("button", { name: /Compact/ }));
    expect(answerCard).not.toHaveBeenCalled();
    fireEvent.click(await panel.findByRole("button", { name: "Close" }));
    expect(answerCard.mock.calls).toEqual([["billing", "c1", "Compact"]]);
  });

  it("keeps a failed reply editable and routes approval to the original thread", async () => {
    const base = { meta: SAMPLE_META, status: "waiting" as const, lastActivity: SAMPLE_META.createdAt, questions: 2, older: false };
    const rows = [{ ...base, decisions: [
      { id: "c1", question: "Which file?", options: [], recommended: null, reviewInThread: false },
      { id: "c2", question: "Run the plan?", options: ["Run it"], recommended: null, reviewInThread: true },
    ] }];
    const answerCard = vi.fn(async () => { throw new Error("Thread paused"); });
    const threadView = vi.fn(async () => SAMPLE_THREAD);
    render(<App api={api({ answerCard, threadView, listThreads: async () => rows })} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
    fireEvent.click(await screen.findByRole("button", { name: /^(Go through \d+ questions|Answer 1 question)$/ }));
    const panel = within(await screen.findByRole("dialog", { name: "Waiting for you" }));
    expect(panel.queryByRole("button", { name: "Run it" })).toBeNull();
    const input = await panel.findByRole("textbox", { name: "Your answer" });
    fireEvent.change(input, { target: { value: "  ledger.rs  " } });
    fireEvent.click(panel.getByRole("button", { name: "Answer" }));
    expect((await panel.findByRole("alert")).textContent).toBe("Thread paused.");
    expect(input).toHaveProperty("value", "  ledger.rs  ");
    expect(answerCard).toHaveBeenCalledWith(SAMPLE_META.id, "c1", "ledger.rs");
    fireEvent.click(panel.getByRole("button", { name: "Decide later" }));
    fireEvent.click(panel.getByRole("button", { name: "Review in thread" }));
    expect(threadView).toHaveBeenCalledWith(SAMPLE_META.id);
    expect(answerCard).toHaveBeenCalledTimes(1);
  });

  it("finds an untitled worker by its displayed ID", async () => {
    const rows = SAMPLE_ROWS.map(row => row.meta.id === SAMPLE_META.id ? {
      ...row, activeWorkers: [{ id: "w42", title: null, provider: "codex", model: null, state: "running" as const }],
    } : row);
    render(<App api={api({ listThreads: async () => rows })} />);
    const panel = within(await screen.findByRole("navigation", { name: "Threads" }));
    await panel.findByRole("button", { name: SAMPLE_META.title });
    fireEvent.change(panel.getByRole("searchbox"), { target: { value: "w42" } });
    expect(panel.getByRole("button", { name: SAMPLE_META.title })).toBeTruthy();
    expect(panel.queryByText("Nightly import fails on empty rows")).toBeNull();
  });

  it("updates a background project live and restores the original draft after a round trip", async () => {
    const listeners = new Set<(id: string) => void>();
    const other = { ...SAMPLE_META, id: "billing", project: "C:\\code\\billing", title: "Check invoices" };
    const background = { meta: other, status: "running" as const, questions: 0, lastActivity: other.createdAt, older: false };
    let waiting = false;
    const client = api({
      listThreads: async () => [
        { ...background, meta: SAMPLE_META },
        waiting ? { ...background, status: "waiting", questions: 1 } : background,
      ],
      onThreadChanged: listener => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      threadView: async id => ({ ...SAMPLE_THREAD, meta: id === other.id ? other : SAMPLE_META }),
    });
    render(<App api={client} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
    const composer = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.change(composer, { target: { value: "Finish the address form" } });
    const panel = within(await screen.findByRole("navigation", { name: "Threads" }));
    expect(await panel.findByRole("button", { name: other.title })).toBeTruthy();
    expect(panel.queryByText("Waiting for you")).toBeNull();
    await act(async () => {
      waiting = true;
      listeners.forEach(listener => listener(other.id));
    });
    expect(panel.getByText("Waiting for you")).toBeTruthy();
    const updated = panel.getByRole("button", { name: other.title });
    expect(panel.getByRole("img", { name: "1 question" })).toBeTruthy();
    fireEvent.click(updated);
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe(""));
    expect(screen.queryByDisplayValue("Finish the address form")).toBeNull();
    expect(within(section("Waiting for you")).getByRole("button", { name: other.title }).getAttribute("aria-current")).toBe("true");
    fireEvent.click(panel.getByRole("button", { name: SAMPLE_META.title }));
    const restored = await screen.findByDisplayValue("Finish the address form");
    fireEvent.change(restored, { target: { value: "" } });
  });

  it("keeps the draft while filtering active workers and clearing the search", async () => {
    const rows = SAMPLE_ROWS.map(row => row.meta.id === SAMPLE_META.id ? {
      ...row, activeWorkers: [{ id: "w", title: "Verify forms", provider: "worker-provider", model: null, state: "running" as const }],
    } : row);
    render(<App api={api({ listThreads: async () => rows })} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
    const message = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.change(message, { target: { value: "Keep my draft" } });
    const panel = within(await screen.findByRole("navigation", { name: "Threads" }));
    fireEvent.change(panel.getByRole("searchbox"), { target: { value: "worker-provider" } });
    expect(panel.getByRole("button", { name: SAMPLE_META.title })).toBeTruthy();
    expect(panel.queryByText("Nightly import fails on empty rows")).toBeNull();
    fireEvent.keyDown(panel.getByRole("searchbox"), { key: "Escape" });
    expect(await screen.findByDisplayValue("Keep my draft")).toBe(message);
    fireEvent.change(message, { target: { value: "" } });
  });

  it("groups threads by where they stand and folds old idle threads", async () => {
    render(<App api={api()} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
    await screen.findByRole("region", { name: "Waiting for you" });

    expect(titles("Waiting for you")).toEqual(["Let customers save addresses at checkout"]);
    expect(within(section("Waiting for you")).getByRole("img", { name: "2 questions" }).textContent).toBe("2");
    expect(within(section("Failed")).getByRole("img", { name: "stuck" }).textContent).toBe("!");
    expect(titles("In progress")).toHaveLength(5);
    expect(within(section("In progress")).getByRole("button", { name: SAMPLE_META.title }).getAttribute("aria-current")).toBe("true");

    // Only the folded ones are counted, and the fold opens on a click.
    expect(titles("Recent")).toHaveLength(3);
    fireEvent.click(within(section("Recent")).getByRole("button", { name: "Earlier · 3" }));
    expect(titles("Recent")).toHaveLength(6);
  });

  it("puts what finished while you were away by itself, and keeps it there while it is read", async () => {
    render(<App api={api()} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
    await screen.findByRole("region", { name: "Finished since last time" });
    const [title] = titles("Finished since last time");
    expect(titles("Recent")).not.toContain(title);
    fireEvent.click(within(section("Finished since last time")).getByRole("button", { name: title! }));
    await waitFor(() => expect(within(section("Finished since last time")).getByRole("button", { name: title! }).getAttribute("aria-current")).toBe("true"));
  });

  it("offers archive on threads that are not running and stop only on running ones", async () => {
    const archiveThread = vi.fn(async () => undefined);
    render(<App api={api({ archiveThread })} initial={{ kind: "new" }} />);
    await screen.findByRole("region", { name: "Recent" });

    expect(within(section("In progress")).queryByRole("button", { name: /^Archive / })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More for Fix flaky checkout test" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Archive" }));
    expect(archiveThread).toHaveBeenCalledWith("t10");
  });

  it("opens the same menu from the dots and right-click", async () => {
    const pinThread = vi.fn(async () => undefined);
    const stopThread = vi.fn(async () => undefined);
    render(<App api={api({ pinThread, stopThread })} initial={{ kind: "new" }} />);
    await screen.findByRole("region", { name: "In progress" });

    fireEvent.click(screen.getByRole("button", { name: "More for Speed up the search page" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Pin", "Rename", "Stop", "Run again", "Open folder"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Stop" }));
    expect(stopThread).toHaveBeenCalledWith("t5");

    const done = within(section("Recent")).getByRole("button", { name: "Rename the promo code field" });
    fireEvent.contextMenu(done);
    const context = await screen.findByRole("menu");
    expect(within(context).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Unpin", "Rename", "Mark as done", "Run again", "Open folder", "Archive"]);
    fireEvent.click(within(context).getByRole("menuitem", { name: "Unpin" }));
    expect(pinThread).toHaveBeenCalledWith("t8", false);
  });

  it("renames in place", async () => {
    const renameThread = vi.fn(async () => undefined);
    render(<App api={api({ renameThread })} initial={{ kind: "new" }} />);
    await screen.findByRole("region", { name: "Recent" });

    fireEvent.click(screen.getByRole("button", { name: "More for Fix flaky checkout test" }));
    fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Rename" }));
    const field = await screen.findByRole("textbox", { name: "Thread title" });
    fireEvent.change(field, { target: { value: "Fix the flaky checkout test" } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.blur(field);
    expect(renameThread).toHaveBeenCalledWith("t10", "Fix the flaky checkout test");
  });

  it("starts a new thread from + and from Ctrl+N, and opens the settings dialog from the gear and Ctrl+,", async () => {
    render(<App api={api()} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
    await screen.findByRole("region", { name: "Recent" });

    act(() => {
      fireEvent.keyDown(window, { key: "n", ctrlKey: true });
    });
    expect(screen.getByRole("button", { name: "New thread" }).getAttribute("aria-current")).toBe("true");

    expect(screen.getByRole("region", { name: "Window" })).toBeTruthy();
    // Spec 64: one dialog over the page, with its own menu.
    fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    expect(within(dialog).getByRole("button", { name: "General" }).getAttribute("aria-current")).toBe("true");
    fireEvent.click(within(dialog).getByRole("button", { name: "Providers" }));
    expect(within(dialog).getByRole("button", { name: "Providers" }).getAttribute("aria-current")).toBe("true");
    expect(await within(dialog).findByRole("heading", { name: "Providers" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close settings" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "New thread" }).getAttribute("aria-current")).toBe("true");

    act(() => {
      fireEvent.keyDown(window, { key: ",", ctrlKey: true });
    });
    expect(await screen.findByRole("dialog", { name: "Settings" })).toBeTruthy();
  });
});

it("keeps ordinary replies recent until the user marks a thread done or reopens it", async () => {
  let done = false;
  const source = SAMPLE_ROWS.find(row => row.meta.id === "t10")!;
  const markThread = vi.fn(async (_id: string, value: boolean) => { done = value; });
  render(<App api={api({ markThread, listThreads: async () => [{ ...source, status: done ? "done" : "idle" }] })} />);
  await screen.findByRole("region", { name: "Recent" });
  expect(screen.queryByRole("region", { name: "Done" })).toBeNull();
  const choose = async (action: string) => {
    fireEvent.click(screen.getByRole("button", { name: "More for " + source.meta.title }));
    fireEvent.click(await screen.findByRole("menuitem", { name: action }));
  };
  await choose("Mark as done");
  await screen.findByRole("region", { name: "Done" });
  expect(markThread).toHaveBeenCalledWith("t10", true, source.lastActivity);
  await choose("Reopen");
  await screen.findByRole("region", { name: "Recent" });
  expect(markThread).toHaveBeenCalledWith("t10", false, source.lastActivity);
});

it("keeps other groups folded and reveals the group when returning by keyboard", async () => {
  const running = { ...SAMPLE_ROWS[2]!, meta: SAMPLE_META, status: "running" as const, older: false };
  const paused = { ...running, meta: { ...SAMPLE_META, id: "paused", title: "Paused thread" }, status: "paused" as const };
  render(<App initial={{ kind: "thread", id: SAMPLE_META.id }} api={api({
    listThreads: async () => [running, paused],
    threadView: async id => ({ ...SAMPLE_THREAD, meta: id === paused.meta.id ? paused.meta : SAMPLE_META }),
  })} />);
  const group = await screen.findByRole("region", { name: "In progress" }, { timeout: 5000 });
  const fold = within(group).getByRole("button", { name: /^In progress/ });
  fireEvent.click(fold);
  expect(fold.getAttribute("aria-expanded")).toBe("false");
  fireEvent.keyDown(window, { key: "ArrowDown", altKey: true });
  await screen.findByRole("heading", { name: "Paused thread" }, { timeout: 5000 });
  expect(fold.getAttribute("aria-expanded")).toBe("false");
  fireEvent.keyDown(window, { key: "ArrowUp", altKey: true });
  await screen.findByRole("heading", { name: SAMPLE_META.title }, { timeout: 5000 });
  expect(fold.getAttribute("aria-expanded")).toBe("true");
});
