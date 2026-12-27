import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { Api } from "./api";
import { App } from "./App";
import type { Automations } from "./contracts/Automations";
import type { PullWatch } from "./contracts/PullWatch";
import { SAMPLE_THREAD } from "./fixtures/sample-thread";
import { SAMPLE_SCHEDULE } from "./fixtures/sample-automations";
import { api } from "./fixtures/threadApi";
import { WatchPull } from "./pages/WatchPull";
import { dayNames } from "./pages/scheduleWords";

afterEach(cleanup);

const watch: PullWatch = {
  repository: "team/project", number: 7, title: "Handle a paused thread", thread: "t1", since: "", failedHead: null,
  attempts: 0, whenChecksPass: null, greenHead: null, seen: [], lastWake: null, problem: null,
};

function open(all: Automations, overrides: Partial<Api> = {}) {
  render(<App initial={{ kind: "automations" }} api={api(undefined, { automations: async () => all, ...overrides })} />);
}

it("makes a schedule with the chosen days and shows why one is refused", async () => {
  const saveSchedule = vi.fn(async () => undefined).mockRejectedValueOnce("Choose a time.");
  open({ schedules: [], watches: [] }, { saveSchedule });
  fireEvent.click(await screen.findByRole("button", { name: "New schedule" }));
  const form = within(screen.getByRole("form", { name: "New schedule" }));
  const save = form.getByRole("button", { name: "Save schedule" });
  expect(save.hasAttribute("disabled")).toBe(true);
  fireEvent.change(form.getByLabelText("What the thread should do"), { target: { value: "Check the build" } });
  fireEvent.change(form.getByLabelText("Time"), { target: { value: "07:15" } });
  fireEvent.click(form.getByRole("button", { name: "Mon" }));
  fireEvent.click(form.getByRole("button", { name: "Sat" }));
  await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
  fireEvent.click(save);
  expect(await form.findByText("Choose a time.")).toBeTruthy();
  expect(saveSchedule).toHaveBeenCalledWith(expect.objectContaining({
    id: null, project: null, message: "Check the build", time: "07:15", days: [2, 3, 4, 5, 6],
    choice: { model: null, thoughtLevel: null, trust: "standard" },
  }));
  fireEvent.click(save);
  await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
});

it("shows what waits and what went wrong, and asks before deleting", async () => {
  const deleteSchedule = vi.fn(async () => undefined);
  const enableSchedule = vi.fn(async () => undefined);
  const row = { ...SAMPLE_SCHEDULE, message: "Check the build", waiting: "All thread slots are busy.", lastRun: { at: "2026-12-22T07:00:00Z", thread: null, problem: "Gemini is unavailable." } };
  open({ schedules: [row], watches: [] }, { deleteSchedule, enableSchedule });
  expect(await screen.findByText(/Due now. All thread slots are busy./)).toBeTruthy();
  expect(screen.getByText(/Gemini is unavailable/)).toBeTruthy();
  fireEvent.click(screen.getByRole("switch", { name: "Turn on Check the build" }));
  await waitFor(() => expect(enableSchedule).toHaveBeenCalledWith("s1", false));
  fireEvent.click(screen.getByRole("button", { name: "Edit Check the build" }));
  const remove = await screen.findByRole("button", { name: "Delete schedule" });
  await waitFor(() => expect(remove.hasAttribute("disabled")).toBe(false));
  fireEvent.click(remove);
  expect(deleteSchedule).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));
  await waitFor(() => expect(deleteSchedule).toHaveBeenCalledWith("s1"));
});

it("opens the thread of the last run and closes the settings", async () => {
  const threadView = vi.fn(async () => SAMPLE_THREAD);
  open({ schedules: [SAMPLE_SCHEDULE], watches: [] }, { threadView });
  fireEvent.click(await screen.findByRole("button", { name: /Last run/ }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(threadView).toHaveBeenCalledWith(SAMPLE_SCHEDULE.lastRun!.thread);
});

it("reads the list again when Harness reports a change", async () => {
  let tell = () => {};
  let all: Automations = { schedules: [], watches: [watch] };
  open(all, { automations: async () => all, onAutomationsChanged: (callback) => { tell = callback; return () => undefined; } });
  expect(await screen.findByText("Handle a paused thread")).toBeTruthy();
  all = { schedules: [], watches: [] };
  tell();
  expect(await screen.findByText(/^None\. Turn it on for a pull request/)).toBeTruthy();
});

it("watches a pull request for this thread, and says when another one does", async () => {
  let watches: PullWatch[] = [{ ...watch, thread: "other" }];
  const watchPull = vi.fn(async (thread: string) => { watches = [{ ...watch, thread }]; });
  const unwatchPull = vi.fn(async () => { watches = []; });
  const calls = { automations: async () => ({ schedules: [], watches }), watchPull, unwatchPull };
  render(<WatchPull api={calls} thread="t1" repository="team/project" number={7} />);
  expect(await screen.findByText(/Another thread watches/)).toBeTruthy();
  fireEvent.click(screen.getByRole("switch", { name: "Watch this pull request", checked: false }));
  fireEvent.click(await screen.findByRole("switch", { name: "Watch this pull request", checked: true }));
  expect(await screen.findByRole("switch", { checked: false })).toBeTruthy();
  expect(watchPull).toHaveBeenCalledWith("t1", 7);
  expect(unwatchPull).toHaveBeenCalledWith("team/project", 7);
});

it("shows what the thread does once the checks pass", async () => {
  const saved = { ...watch, whenChecksPass: "Merge it as asked" };
  open({ schedules: [], watches: [saved] });
  expect(await screen.findByText("When all checks pass: Merge it as asked")).toBeTruthy();
  cleanup();
  const calls = { automations: async () => ({ schedules: [], watches: [saved] }), watchPull: vi.fn(), unwatchPull: vi.fn() };
  render(<WatchPull api={calls} thread="t1" repository="team/project" number={7} />);
  expect(await screen.findByText(/told to: Merge it as asked/)).toBeTruthy();
});

it("names common sets of days", () => {
  expect([[1, 2, 3, 4, 5, 6, 7], [1, 2, 3, 4, 5], [6, 7], [1, 3]].map(dayNames)).toEqual(["Every day", "Weekdays", "Weekends", "Mon, Wed"]);
});
