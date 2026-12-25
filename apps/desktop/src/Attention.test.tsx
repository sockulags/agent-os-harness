import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Attention, needsLook, waitingCount, withAnswers } from "./components/attention";
import type { ThreadRow } from "./contracts/ThreadRow";
import type { ThreadStatus } from "./contracts/ThreadStatus";
import { sends } from "./lib/touch";
import { SAMPLE_META } from "./fixtures/sample-thread";

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

const URGENT: ThreadStatus[] = ["waiting", "blocked", "stuck"];
const row = (title: string, status: ThreadRow["status"]) => ({ meta: { ...SAMPLE_META, id: title, title }, status, questions: 0, lastActivity: SAMPLE_META.createdAt }) as ThreadRow;
const ask = (more = {}) => ({ id: "c", question: "Which address?", options: ["Home", "Work"], recommended: "Home", reviewInThread: false, ...more });
const cards = () => screen.getAllByTitle("Open the thread");
const matters = () => cards().map((card) => card.children[1]?.textContent);
const from = () => cards().map((card) => card.children[0]?.children[1]?.textContent);

it("lists what waits before what stopped, and leaves out what goes on or is finished", () => {
  const rows = [row("Works", "running"), row("Finished", "idle"), row("Stopped", "stuck"), row("Asks", "waiting")];
  const open = vi.fn();
  render(<Attention statuses={URGENT} rows={rows} onOpen={open} />);
  expect(matters()).toEqual(["Waits for your answer", "Stopped on a problem"]);
  fireEvent.click(screen.getByRole("button", { name: /Asks/ }));
  expect(open).toHaveBeenCalledWith("Asks");
  expect(waitingCount(rows)).toBe(1);
  expect(rows.filter(needsLook).map(({ meta }) => meta.id)).toEqual(["Stopped", "Asks"]);
});

it("says what a thread asks or why it stopped, and which project it belongs to", () => {
  const asks = { ...row("Asks", "waiting"), decisions: [ask({ options: [] })] } as ThreadRow;
  const stopped = { ...row("Stopped", "stuck"), problem: "The import file has no header row." } as ThreadRow;
  const theirs = { ...row("Theirs", "waiting"), meta: { ...SAMPLE_META, id: "theirs", title: "Theirs", member: { project: "p1", chat: false } } } as ThreadRow;
  render(<Attention statuses={URGENT} rows={[asks, stopped, theirs]} projects={new Map([["p1", "Web shop"]])} onOpen={() => {}} />);
  expect(matters()).toEqual(["Which address?", "Waits for your answer", "The import file has no header row."]);
  expect(from()).toEqual(["my-store · Asks", "Web shop · Theirs", "my-store · Stopped"]);
});

it("answers a short question in its own thread, and says why an answer failed", async () => {
  const rows = ["one", "two"].map((id) => ({ ...row(id, "waiting"), decisions: [ask()] }) as ThreadRow);
  const answer = vi.fn(async () => { throw new Error("Thread paused"); });
  const open = vi.fn();
  render(<Attention statuses={URGENT} rows={rows} onOpen={open} onAnswer={answer} />);
  const second = within(screen.getAllByRole("listitem")[1]!);
  fireEvent.click(second.getByRole("button", { name: /^Home/ }));
  // It can be taken back for a moment, and goes at once when the page is left.
  expect(answer).not.toHaveBeenCalled();
  window.dispatchEvent(new Event("pagehide"));
  expect(answer.mock.calls).toEqual([["two", "c", "Home"]]);
  expect((await second.findByRole("alert")).textContent).toContain("Thread paused");
  expect(second.getByRole("button", { name: "Work" }).hasAttribute("disabled")).toBe(false);
  expect(open).not.toHaveBeenCalled();
});

it("sends nothing when the answer is taken back, and tells the page about both", () => {
  const rows = [{ ...row("one", "waiting"), decisions: [ask()] } as ThreadRow];
  const answer = vi.fn(async () => {});
  const onPick = vi.fn();
  const { unmount } = render(<Attention statuses={URGENT} rows={rows} onOpen={() => {}} onAnswer={answer} onPick={onPick} />);
  fireEvent.click(screen.getByRole("button", { name: "Work" }));
  expect(screen.getByRole("status").textContent).toContain("You answered: Work");
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(onPick.mock.calls).toEqual([["one", true], ["one", false]]);
  unmount();
  expect(answer).not.toHaveBeenCalled();
});

it("takes the user's own words, and sends them when the page is left", () => {
  const rows = [{ ...row("one", "waiting"), decisions: [ask()] } as ThreadRow];
  const answer = vi.fn(async () => {});
  const { unmount } = render(<Attention statuses={URGENT} rows={rows} onOpen={() => {}} onAnswer={answer} />);
  fireEvent.click(screen.getByRole("button", { name: "Other answer" }));
  const field = screen.getByLabelText("Your answer to Which address?");
  fireEvent.change(field, { target: { value: " Both " } });
  fireEvent.submit(field.closest("form")!);
  unmount();
  expect(answer.mock.calls).toEqual([["one", "c", "Both"]]);
});

it("counts an answered thread as working until the answer has gone", () => {
  const rows = [{ ...row("one", "waiting"), questions: 1 }, { ...row("two", "waiting"), questions: 2, decisions: [ask(), ask({ id: "d" })] }] as ThreadRow[];
  const told = withAnswers(rows, new Set(["one", "two"]));
  expect(told.map(({ status, questions }) => [status, questions])).toEqual([["running", 0], ["waiting", 1]]);
  expect(told[1]?.decisions?.map(({ id }) => id)).toEqual(["d"]);
});

it("leaves plans, permissions and long lists of options to the thread", () => {
  const rows = [ask({ reviewInThread: true }), ask({ options: ["A", "B", "C", "D"] })].map((decision, index) => ({ ...row(`t${index}`, "waiting"), decisions: [decision] }) as ThreadRow);
  render(<Attention statuses={URGENT} rows={rows} onOpen={() => {}} onAnswer={async () => {}} />);
  expect(screen.queryByRole("group")).toBeNull();
  expect(screen.getAllByRole("button", { name: "Answer in the thread" })).toHaveLength(2);
});

it("keeps a new question out of the list while the user writes", () => {
  const list = (rows: ThreadRow[], hold: boolean) => <Attention statuses={URGENT} rows={rows} hold={hold} onOpen={() => {}} />;
  const { rerender } = render(list([row("Asks", "waiting")], false));
  rerender(list([row("Asks", "waiting")], true));
  rerender(list([row("Asks", "waiting"), row("New", "waiting")], true));
  expect(from()).toEqual(["my-store · Asks"]);
  rerender(list([row("Asks", "waiting"), row("New", "waiting")], false));
  expect(from()).toEqual(["my-store · Asks", "my-store · New"]);
});

it("shows nothing when nothing needs the user", () => {
  const { container } = render(<Attention statuses={URGENT} rows={[row("Finished", "idle"), row("Works", "running")]} onOpen={() => {}} />);
  expect(container.innerHTML).toBe("");
});

it("sends with Enter at a keyboard and makes a new line on a phone", () => {
  const key = (more = {}) => ({ key: "Enter", shiftKey: false, ctrlKey: false, metaKey: false, nativeEvent: { isComposing: false }, ...more });
  expect(sends(key())).toBe(true);
  expect(sends(key({ shiftKey: true }))).toBe(false);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  expect(sends(key())).toBe(false);
  expect(sends(key({ metaKey: true }))).toBe(true);
});
