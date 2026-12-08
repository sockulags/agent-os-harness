import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Api } from "./api";
import { App } from "./App";
import type { ThreadView } from "./contracts/ThreadView";
import { SAMPLE_CHOICES, SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";

function api(view: ThreadView = SAMPLE_THREAD, overrides: Partial<Api> = {}): Api {
  return {
    appVersion: async () => "1.2.3",
    probeMatrix: async () => null,
    themeOverride: async () => null,
    mainAgents: async () => SAMPLE_CHOICES,
    listThreads: async () => [SAMPLE_META],
    threadView: async () => view,
    startThread: vi.fn(async () => SAMPLE_META.id),
    sendMessage: vi.fn(async () => undefined),
    stopTurn: vi.fn(async () => undefined),
    stopWorker: vi.fn(async () => undefined),
    answerCard: vi.fn(async () => true),
    onThreadChanged: () => () => undefined,
    runProbe: vi.fn(async () => {
      throw new Error("no probe in this test");
    }),
    onProbeProgress: () => () => undefined,
    ...overrides,
  };
}

const thread = { kind: "thread", id: SAMPLE_META.id } as const;

afterEach(cleanup);

describe("thread view", () => {
  it("shows the run's journey and stage, folded tool calls and gate refusals", async () => {
    render(<App api={api()} initial={thread} />);

    const run = await screen.findByLabelText("Run");
    expect(run.textContent).toBe("Run lost-postcode: it-is-broken · runtime-forensics · begun");
    const tools = document.querySelectorAll('[data-kind="tool"]');
    expect(tools).toHaveLength(2);
    expect(tools[0]?.textContent).toBe("readRead src/forms/address.tscompleted");
    const refusal = screen.getByRole("note", { name: "Gate refused" });
    expect(within(refusal).getByText(/This run has not begun/)).toBeTruthy();
    expect(screen.getByLabelText("Task list").querySelectorAll("li")).toHaveLength(4);
    expect(screen.getByText(/The postcode is dropped in serialize/)).toBeTruthy();
  });

  it("shows each worker as a row that opens its own transcript", async () => {
    render(<App api={api()} initial={thread} />);

    const workers = await screen.findByRole("region", { name: "Workers" });
    const rows = within(workers).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("builder");
    expect(rows[0]?.textContent).toContain("codex · gpt-5.5-codex");
    expect(rows[0]?.textContent).toContain("done");
    expect(rows[0]?.textContent).toContain("2 files changed");
    expect(rows[1]?.textContent).toContain("reviewer");
    expect(rows[1]?.textContent).toContain("running");
    expect(screen.queryByRole("region", { name: /Transcript of/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show builder w1 on codex" }));
    const transcript = screen.getByRole("region", { name: "Transcript of builder w1 on codex" });
    expect(within(transcript).getByText("pnpm test serialize")).toBeTruthy();
    expect(within(transcript).getByText("src/forms/serialize.test.ts")).toBeTruthy();
    expect(within(transcript).getByText("9,400 in / 610 out")).toBeTruthy();
    // The worker's tool calls stay out of the main agent's transcript.
    expect(document.querySelectorAll('[data-kind="tool"]')).toHaveLength(4);

    fireEvent.click(screen.getByRole("button", { name: "Hide builder w1 on codex" }));
    expect(screen.queryByRole("region", { name: /Transcript of/ })).toBeNull();
  });

  it("stops a running worker from its row, and offers no stop for a finished one", async () => {
    const calls = api();
    render(<App api={calls} initial={thread} />);

    await screen.findByRole("region", { name: "Workers" });
    expect(screen.queryByRole("button", { name: "Stop builder w1 on codex" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop reviewer w2 on claude" }));
    expect(calls.stopWorker).toHaveBeenCalledWith(SAMPLE_META.id, "w2");
  });

  it("shows no workers section in a thread without workers", async () => {
    render(<App api={api({ ...SAMPLE_THREAD, workers: [] })} initial={thread} />);

    await screen.findByLabelText("Run");
    expect(screen.queryByRole("region", { name: "Workers" })).toBeNull();
  });

  it("answers a waiting card and stops a running turn", async () => {
    const calls = api();
    render(<App api={calls} initial={thread} />);

    const card = await screen.findByRole("group", { name: "Question for you" });
    fireEvent.click(within(card).getByRole("button", { name: "Refuse" }));
    expect(calls.answerCard).toHaveBeenCalledWith("card-1", "Refuse");

    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(calls.stopTurn).toHaveBeenCalled();
  });

  it("sends a message when no turn runs, and shows an answered card as answered", async () => {
    const idle: ThreadView = {
      ...SAMPLE_THREAD,
      turnRunning: false,
      items: SAMPLE_THREAD.items.map((item) => (item.type === "card" ? { ...item, answer: "Refuse" } : item)),
    };
    const calls = api(idle);
    render(<App api={calls} initial={thread} />);

    expect(await screen.findByText("You answered: Refuse")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Fix it then" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "Fix it then");
  });
});

describe("new thread", () => {
  it("offers only fit providers and says why the others cannot be main agent", async () => {
    const calls = api();
    render(<App api={calls} />);

    const gemini = await screen.findByRole("radio", { name: /gemini/ });
    expect((gemini as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/cannot be main agent: the probe found it not ready/)).toBeTruthy();
    expect((screen.getByRole("radio", { name: /claude/ }) as HTMLInputElement).checked).toBe(true);

    fireEvent.click(screen.getByRole("radio", { name: /codex/ }));
    fireEvent.change(screen.getByLabelText("Project folder (optional)"), { target: { value: "C:\\code\\e-forms" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Why is the form slow?" } });
    fireEvent.click(screen.getByRole("button", { name: "Start thread" }));
    expect(calls.startThread).toHaveBeenCalledWith("codex", "C:\\code\\e-forms", "Why is the form slow?");
  });

  it("lists earlier threads in the sidebar", async () => {
    render(<App api={api()} />);
    const nav = screen.getByRole("navigation", { name: "Threads" });
    expect(await within(nav).findByText(SAMPLE_META.title)).toBeTruthy();
  });
});
