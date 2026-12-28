import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ThreadItem } from "./contracts/ThreadItem";
import { SAMPLE_THREAD } from "./fixtures/sample-thread";
import { ThreadPage } from "./pages/ThreadPage";

function open(id = "a", items: ThreadItem[] = SAMPLE_THREAD.items) {
  const view = { ...SAMPLE_THREAD, meta: { ...SAMPLE_THREAD.meta, id }, items, workers: [], plan: [], subagents: [], turnRunning: false };
  const onSend = vi.fn();
  const onDismiss = vi.fn();
  const page = (rows: ThreadItem[]) => <ThreadPage view={{ ...view, items: rows }} onSend={onSend} onDismiss={onDismiss} onAttach={vi.fn()} onStop={vi.fn()}
    media={{ src: vi.fn(), open: vi.fn(), reveal: vi.fn(), previewHtml: vi.fn() }}
    onSteer={vi.fn()} onUnqueue={vi.fn()} onAnswer={vi.fn()} onStopWorker={vi.fn()}
    onUndoSetting={vi.fn()} error={null} choice={null} onChoice={vi.fn()} />;
  const result = render(page(items));
  const composer = screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
  return { ...result, composer, onSend, onDismiss, refresh: (rows: ThreadItem[]) => result.rerender(page(rows)) };
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("thread navigation", () => {
  it("skips unchanged history while typing and renders new messages immediately", () => {
    const row = SAMPLE_THREAD.items.find(item => item.type === "agent")!;
    const text = vi.fn(() => "First reply");
    const item = { ...row, get text() { return text(); } };
    const { composer, refresh } = open("typing", [item]);
    expect(screen.getByText("First reply")).toBeTruthy();
    text.mockClear();
    fireEvent.change(composer, { target: { value: "still typing" } });
    expect(text).not.toHaveBeenCalled();
    refresh([item, { ...row, text: "Next reply" }]);
    expect(screen.getByText("Next reply")).toBeTruthy();
    expect(composer.value).toBe("still typing");
  });

  it("finds a tool in a folded turn, reveals the turn, activity and tool group and leaves the composer and open card alone", () => {
    const { composer, onDismiss, container } = open();
    fireEvent.change(composer, { target: { value: "continue later" } });
    fireEvent.keyDown(composer, { ctrlKey: true, key: "f" });
    const search = screen.getByRole("textbox", { name: "Search messages" });
    fireEvent.change(search, { target: { value: "GREP -N POSTCODE" } });
    expect(container.querySelector("[data-thread-match]")?.textContent).toContain("grep -n postcode");
    expect(container.querySelectorAll("details[open] [data-thread-match]")).toHaveLength(1);
    expect(container.querySelector("details[open] details[open] details[open] [data-thread-match]")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Collapse activity" }));
    expect(container.querySelectorAll("details[open]")).toHaveLength(0);
    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.queryByRole("search")).toBeNull();
    expect(onDismiss).not.toHaveBeenCalled();
    expect(composer.value).toBe("continue later");
  });

  it("moves through decisions, code, questions, results and persisted bookmarks", () => {
    const first = open();
    const message = first.container.querySelector<HTMLElement>('[data-kind="agent"]')!;
    fireEvent.click(within(message).getByRole("button", { name: "Bookmark message" }));
    first.unmount();
    const { container } = open();
    fireEvent.keyDown(document.body, { ctrlKey: true, key: "f" });
    const filter = screen.getByRole("combobox", { name: "Filter thread" });
    const selected = () => container.querySelector<HTMLElement>("[data-thread-match]");
    for (const [value, expected] of [["Decisions", "decision"], ["Code", "result"], ["Questions", "question"], ["Results", "result"], ["Bookmarks", "result"]]) {
      fireEvent.change(filter, { target: { value } });
      expect(selected()?.dataset.threadEntry).toBe(expected);
    }
    fireEvent.click(screen.getByRole("button", { name: "Remove bookmark" }));
    expect(selected()).toBeNull();
    expect(screen.getByText("No matches")).toBeTruthy();
  });

  it("restores only the current thread's local text and removes it on send", () => {
    const a = open("a");
    fireEvent.change(a.composer, { target: { value: "unsent words" } });
    a.unmount();
    const b = open("b");
    expect(b.composer.value).toBe("");
    b.unmount();
    const restored = open("a");
    expect(restored.composer.value).toBe("unsent words");
    fireEvent.keyDown(restored.composer, { key: "Enter" });
    expect(restored.onSend).toHaveBeenCalledWith("unsent words", []);
    restored.unmount();
    expect(open("a").composer.value).toBe("");
  });

  it("wraps keyboard navigation and keeps same-time replies distinct without storing message text", () => {
    const items = ["value A", "value B"].map<ThreadItem>((text) => ({
      type: "agent", text, at: "2030-01-01T10:00:00Z", media: [], diffs: [],
    }));
    const { container } = open("a", items);
    fireEvent.click(screen.getAllByRole("button", { name: "Bookmark message" })[1]!);
    expect(JSON.stringify(localStorage)).not.toContain("value B");
    fireEvent.keyDown(document.body, { ctrlKey: true, key: "f" });
    const search = screen.getByRole("textbox", { name: "Search messages" });
    const hit = () => container.querySelector("[data-thread-match]")?.textContent;
    fireEvent.change(search, { target: { value: "value" } });
    expect(hit()).toContain("value A");
    fireEvent.keyDown(search, { key: "Enter", shiftKey: true });
    expect(hit()).toContain("value B");
    fireEvent.keyDown(search, { key: "Enter" });
    expect(hit()).toContain("value A");
    fireEvent.change(screen.getByRole("combobox", { name: "Filter thread" }), { target: { value: "Bookmarks" } });
    expect(screen.getByText("1 of 1")).toBeTruthy();
    expect(hit()).toContain("value B");
  });

  it("offers a jump only when a reply arrived since the previous visit", () => {
    open().unmount();
    const reply = (text: string): ThreadItem => ({ type: "agent", text, at: "2030-01-01T10:00:00Z", media: [], diffs: [] });
    const items = [...SAMPLE_THREAD.items, reply("Two fixes"), reply("Ready to review")];
    const next = open("a", items);
    fireEvent.click(screen.getByRole("button", { name: /2 new since/ }));
    expect(screen.queryByText(/since your last visit/)).toBeNull();
    next.unmount();
    open("a", items);
    expect(screen.queryByText(/since your last visit/)).toBeNull();
  });

  it("counts replies while the app is in the background without counting active work", () => {
    const { refresh } = open();
    const reply = (at: string): ThreadItem => ({ type: "agent", text: "A status", at, media: [], diffs: [] });
    const items = [...SAMPLE_THREAD.items, reply("2030-01-01T10:00:00Z")];
    refresh(items);
    fireEvent.blur(window);
    refresh([...items, reply("2030-01-01T10:01:00Z")]);
    fireEvent.focus(window);
    // One reply is in sight anyway.
    expect(screen.queryByText(/since your last visit/)).toBeNull();
    fireEvent.blur(window);
    refresh([...items, ...["01", "02", "03"].map((minute) => reply(`2030-01-01T10:${minute}:00Z`))]);
    expect(screen.queryByText(/since your last visit/)).toBeNull();
    fireEvent.focus(window);
    expect(screen.getByText(/2 new since/)).toBeTruthy();
  });
});

it("shows the buttons under an own message once it is tapped", () => {
  const { container } = open();
  const message = container.querySelector<HTMLElement>('[data-kind="user"]')!;
  expect(message.dataset.tapped).toBeUndefined();
  fireEvent.click(message);
  expect(message.dataset.tapped).toBe("true");
  fireEvent.click(within(message).getByRole("button", { name: "Copy message" }));
  expect(message.dataset.tapped).toBe("true");
});

describe("next message", () => {
  const rows: ThreadItem[] = [
    { type: "user", text: "Hur gick det?", at: "2026-12-27T10:00:00Z", attachments: [], steered: false },
    { type: "agent", text: "Two tests failed.", at: "2026-12-27T10:01:00Z", media: [], diffs: [] },
  ];

  it("uses the user's language and only fills the draft on plain Tab", () => {
    const { composer, onSend } = open("suggest", rows);
    expect(composer.placeholder).toContain("Vad orsakar felet?");
    expect(composer.value).toBe("");
    expect(fireEvent.keyDown(composer, { key: "Tab", shiftKey: true })).toBe(true);
    expect(fireEvent.keyDown(composer, { key: "Tab", isComposing: true })).toBe(true);
    expect(fireEvent.keyDown(composer, { key: "Tab" })).toBe(false);
    expect(composer.value).toBe("Vad orsakar felet?");
    fireEvent.change(composer, { target: { value: "" } });
    expect(fireEvent.keyDown(composer, { key: "Tab" })).toBe(true);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("keeps normal navigation for a draft, a dismissed suggestion and an open question", () => {
    const { composer, refresh } = open("skip", rows);
    fireEvent.change(composer, { target: { value: "Mine" } });
    expect(fireEvent.keyDown(composer, { key: "Tab" })).toBe(true);
    expect(composer.value).toBe("Mine");
    fireEvent.change(composer, { target: { value: "" } });
    fireEvent.keyDown(composer, { key: "Escape" });
    expect(fireEvent.keyDown(composer, { key: "Tab" })).toBe(true);
    refresh([{ type: "card", id: "c", question: "Proceed?", options: [], answer: null, at: "",
      recommended: null, steps: [], auto: false, dismissed: false },
      ...rows, { type: "agent", text: "The tests passed.", at: "2026-12-27T10:02:00Z", media: [], diffs: [] }]);
    expect(composer.placeholder).toBe("Write your answer");
    expect(fireEvent.keyDown(composer, { key: "Tab" })).toBe(true);
  });

  it("accepts only a cancelable mobile space outside composition", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(pointer: coarse)", addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    try {
      const { composer, onSend } = open("space", rows);
      const insert = (options: InputEventInit) => fireEvent(composer, new InputEvent("beforeinput", {
        cancelable: true, inputType: "insertText", data: " ", ...options,
      }));
      expect(insert({ isComposing: true })).toBe(true);
      expect(insert({ cancelable: false })).toBe(true);
      expect(insert({ inputType: "insertFromPaste" })).toBe(true);
      expect(insert({ data: "a" })).toBe(true);
      expect(composer.value).toBe("");
      expect(insert({})).toBe(false);
      expect(composer.value).toBe("Vad orsakar felet?");
      expect(onSend).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
