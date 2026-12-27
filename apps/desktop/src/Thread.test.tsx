import { api } from "./fixtures/threadApi";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { App } from "./App";
import type { ThreadItem } from "./contracts/ThreadItem";
import { thread } from "./fixtures/openThread";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";

describe("thread view", () => {
  it("keeps details closed by default and pauses the entire thread from Stop", async () => {
    const pauseThread = vi.fn(async () => {});
    const calls = api(SAMPLE_THREAD, { pauseThread });
    render(<App api={calls} initial={thread} />);
    const details = await screen.findByRole("button", { name: "Work details" });
    expect(details.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(details);
    expect(details.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Stop" }));
    expect(pauseThread).toHaveBeenCalledWith(SAMPLE_META.id);
    expect(calls.stopTurn).not.toHaveBeenCalled();
  });

  it("pins a live visual without remounting it, restores the open worker and clears the pin on thread change", async () => {
    const items: ThreadItem[] = [
      { type: "render", id: "forecast", title: "Sales by month", height: 320, at: SAMPLE_META.createdAt },
    ];
    const next = { ...SAMPLE_META, id: "another-thread", title: "Another project" };
    const calls = api(SAMPLE_THREAD, {
      listThreads: async () => [SAMPLE_META, next].map((meta) => ({
        meta, status: "idle" as const, questions: 0, lastActivity: meta.createdAt, older: false,
      })),
      threadView: async (id) => ({ ...SAMPLE_THREAD, items, meta: id === next.id ? next : SAMPLE_META }),
    });
    render(<App api={calls} initial={thread} />);
    const frame = await screen.findByTitle("Sales by month");
    fireEvent.click(screen.getByRole("button", { name: "Show builder w1 on codex" }));
    fireEvent.click(screen.getByRole("button", { name: "Pin visual" }));
    expect(screen.getByRole("complementary", { name: "Pinned visual" })).toBeTruthy();
    expect(screen.getByTitle("Sales by month")).toBe(frame);
    fireEvent.click(screen.getByRole("button", { name: "Show work" }));
    expect(screen.queryByRole("complementary", { name: "Pinned visual" })).toBeNull();
    expect(screen.getByRole("button", { name: "Hide builder w1 on codex" })).toBeTruthy();
    expect(screen.getByTitle("Sales by month")).toBe(frame);
    fireEvent.click(screen.getByRole("button", { name: "Pin visual" }));
    fireEvent.click(screen.getByRole("button", { name: next.title }));
    await screen.findByRole("heading", { name: next.title });
    expect(screen.queryByRole("complementary", { name: "Pinned visual" })).toBeNull();
    expect(screen.getByRole("button", { name: "Pin visual" })).toBeTruthy();
  });

  it("reopens a stored visual reply without sending raw page errors", async () => {
    const sendMessage = vi.fn(async () => undefined);
    const items: ThreadItem[] = [
      { type: "render", id: "forecast", title: "Sales by month", height: 320, at: SAMPLE_META.createdAt },
      { type: "agent", text: "Sales rose.", media: [], diffs: [], at: SAMPLE_META.createdAt },
    ];
    render(<App api={api({ ...SAMPLE_THREAD, items }, { sendMessage })} initial={thread} />);
    const frame = await screen.findByTitle("Sales by month") as HTMLIFrameElement;
    expect(frame.src).toBe("render://localhost/forecast");
    expect(frame.compareDocumentPosition(screen.getByText("Sales rose.")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent(window, new MessageEvent("message", { source: frame.contentWindow, data: { type: "error", message: "Bad label" } }));
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("says in plain words what kind of work runs, folded tool calls and gate refusals", async () => {
    render(<App api={api()} initial={thread} />);

    // The header is only the title; where the work stands, in plain words and in the beta's own names, is a hover away.
    const title = await screen.findByRole("heading", { name: SAMPLE_META.title, level: 1 });
    expect(title.getAttribute("title")).toContain("Bug fix · working (run lost-postcode, it-is-broken, runtime-forensics)");
    const tools = document.querySelectorAll('[data-kind="tool"]');
    expect(tools).toHaveLength(2);
    expect(tools[0]?.textContent).toBe("readRead src/forms/address.tscompleted");
    const refusal = screen.getByRole("note", { name: "Gate refused" });
    expect(within(refusal).getByText(/This run has not begun/)).toBeTruthy();
    // The task list sits folded at the foot of the work card.
    const tasks = screen.getByRole("group", { name: "Plan" });
    // The playbook is a label, the steps are rows with a dot each.
    fireEvent.click(within(tasks).getByRole("button", { name: /^Plan/ }));
    expect(tasks.querySelectorAll("li")).toHaveLength(3);
    expect(tasks.querySelector('[data-status="inProgress"]')?.textContent).toContain("Find where it is dropped");
    expect(screen.getByText(/The postcode is dropped in serialize/)).toBeTruthy();
  });

  it("folds a finished turn under one line, and its steps into activity lines that open", async () => {
    render(<App api={api()} initial={thread} />);

    const turn = (await screen.findByTitle(/^read 1 file · 1 search · 1 step not allowed/)).closest("details");
    expect(turn?.dataset.kind).toBe("turn");
    expect(turn?.open).toBe(false);
    // The turn's last message stays outside the fold.
    expect(turn?.textContent).not.toContain("The postcode is dropped");

    const lines = await screen.findAllByText("read 1 file · 1 search");
    const activity = lines[0]?.closest("details");
    expect(activity?.open).toBe(false);
    fireEvent.click(lines[0] as HTMLElement);
    expect(activity?.open).toBe(true);
    expect(within(activity as HTMLElement).getByText("grep -n postcode src/forms")).toBeTruthy();
    // Harness calls read as their values, not as JSON.
    expect(screen.getByText("playbooks/investigation.md").parentElement?.textContent).toBe("Read playbook playbooks/investigation.md");
    expect(screen.getByRole("button", { name: /^Model:/ }).textContent).toContain("Claude · Opus 5.5");
    expect(screen.getByRole("button", { name: /^Permissions:/ }).getAttribute("title")).toContain("under Settings → Permissions");
    expect(screen.getByRole("heading", { name: SAMPLE_META.title }).getAttribute("title")).toMatch(/^C:\\code\\my-store · 18.2k in \/ 940 out · /);
    // The project stays accessible without a second visible line.
    const section = screen.getByRole("region", { name: "In progress" });
    expect(within(section).getByRole("button", { name: SAMPLE_META.title }).getAttribute("aria-current")).toBe("true");
    expect(within(section).getByRole("button", { name: SAMPLE_META.title }).getAttribute("title")).toContain("my-store");
  });

  it("shows an agent reply as Markdown with a code block named by its file", async () => {
    render(<App api={api()} initial={thread} />);
    const block = (await screen.findAllByRole("button", { name: "Copy" }))[0]?.closest('[data-kind="code"]') as HTMLElement;
    expect(within(block).getByText("src/forms/serialize.ts")).toBeTruthy();
    expect(within(block).getByText("diff")).toBeTruthy();
    expect(within(block).getByText(/name !== "promoCode"/).className).toContain("emerald");
    expect(screen.getByText("one").tagName).toBe("STRONG");
  });
});

describe("live turns and earlier messages", () => {
  it("spec 69: shows the words on their way and what the turn is doing", async () => {
    render(<App api={api({ ...SAMPLE_THREAD, items: SAMPLE_THREAD.items.filter((item) => item.type !== "card"), live: { thought: false, text: "The postcode is dropped in **serialize**" } })} initial={thread} />);
    expect(await screen.findByText("serialize")).toBeTruthy();
    const working = screen.getByLabelText("Working");
    expect(working.textContent).toContain("Working");
    cleanup();

    render(<App api={api()} initial={thread} />);
    // An open question comes before what runs.
    expect(await screen.findByRole("group", { name: "Question for you" })).toBeTruthy();
    expect(screen.queryByLabelText("Working")).toBeNull();
    cleanup();

    render(<App api={api({ ...SAMPLE_THREAD, items: SAMPLE_THREAD.items.filter((item) => item.type !== "card") })} initial={thread} />);
    const status = await screen.findByLabelText("Working");
    expect(status.textContent).toContain("Working");
    expect(status.textContent).not.toContain("pnpm vitest run src/forms");
  });

  it("spec 70: an earlier message can be changed and sent again, and a turn shows its time", async () => {
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false });
    render(<App api={calls} initial={thread} />);
    expect((await screen.findAllByTitle(/^42\d* tokens in, 18\d* out$/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Edit and send again" })[0] as HTMLElement);
    const box = screen.getByLabelText("Message") as HTMLTextAreaElement;
    expect(box.value).toBe("Why does the address form lose the postcode?");
    fireEvent.change(box, { target: { value: "Why does it lose the city?" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, expect.stringContaining("I mean:\n\nWhy does it lose the city?"), []);
  });
});
