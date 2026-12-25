import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Attention, waitingCount } from "./components/attention";
import type { ThreadRow } from "./contracts/ThreadRow";
import { sends } from "./lib/touch";
import { SAMPLE_META } from "./fixtures/sample-thread";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const row = (title: string, status: ThreadRow["status"]) => ({ meta: { ...SAMPLE_META, id: title, title }, status, questions: 0, lastActivity: SAMPLE_META.createdAt }) as ThreadRow;

it("lists what waits before what works, and leaves out what is finished", () => {
  const rows = [row("Works", "running"), row("Finished", "idle"), row("Asks", "waiting"), row("Stopped", "stuck")];
  const open = vi.fn();
  render(<Attention rows={rows} onOpen={open} />);
  expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["AsksWaits for your answer", "StoppedStopped on a problem", "WorksWorking"]);
  fireEvent.click(screen.getByRole("button", { name: /Asks/ }));
  expect(open).toHaveBeenCalledWith("Asks");
  expect(waitingCount(rows)).toBe(1);
});

it("says what a thread asks or why it stopped, and leaves project threads to their project", () => {
  const asks = { ...row("Asks", "waiting"), decisions: [{ id: "c", question: "Which address?", options: [], recommended: null, reviewInThread: false }] } as ThreadRow;
  const stopped = { ...row("Stopped", "stuck"), problem: "The import file has no header row." } as ThreadRow;
  const theirs = { ...row("In a project", "waiting"), meta: { ...SAMPLE_META, member: { project: "p1", chat: false } } } as ThreadRow;
  render(<Attention rows={[asks, stopped, theirs]} grouped={new Set(["p1"])} onOpen={() => {}} />);
  expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["AsksWhich address?", "StoppedThe import file has no header row."]);
});

it("shows nothing when nothing goes on", () => {
  const { container } = render(<Attention rows={[row("Finished", "idle")]} onOpen={() => {}} />);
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
