import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Api } from "@/api";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { SAMPLE_SCHEDULE } from "@/fixtures/sample-automations";
import { SAMPLE_PROJECT, SAMPLE_PROJECT_ROWS } from "@/fixtures/sample-projects";
import { openProject, showProject as shown } from "@/fixtures/projectView";

beforeEach(() => localStorage.clear());
afterEach(cleanup);

const [, first] = SAMPLE_PROJECT_ROWS as [ThreadRow, ThreadRow];

it("sums up what happened while the user was away, until it is closed", async () => {
  const visitProject = vi.fn<NonNullable<Api["visitProject"]>>().mockResolvedValue(null)
    .mockResolvedValueOnce({ since: "2026-12-25T08:00:00.000Z", items: [{ thread: first.meta.id, title: first.meta.title, status: first.status, words: "The API accepts codes" }] });
  shown({ visitProject });
  await openProject();
  const summary = await screen.findByRole("region", { name: "While you were away" });
  expect(within(summary).getByText("The API accepts codes")).toBeTruthy();
  // Reading a thread and coming back keeps it.
  fireEvent.click(within(summary).getByRole("button", { name: new RegExp(first.meta.title) }));
  fireEvent.click(await screen.findByRole("button", { name: "Back to Web shop" }));
  const again = await screen.findByRole("region", { name: "While you were away" });
  fireEvent.click(within(again).getByRole("button", { name: "Close the summary" }));
  expect(screen.queryByRole("region", { name: "While you were away" })).toBeNull();
});

it("leaves a thread that waits out of the summary, since its question stands right under it", async () => {
  const asks = SAMPLE_PROJECT_ROWS.find(({ status }) => status === "waiting")!;
  const item = { thread: asks.meta.id, title: asks.meta.title, status: asks.status, words: "Which one?" };
  const done = { thread: first.meta.id, title: first.meta.title, status: first.status, words: "The API accepts codes" };
  shown({ visitProject: async () => ({ since: "2026-12-25T08:00:00.000Z", items: [item, done] }) });
  await openProject();
  const summary = within(await screen.findByRole("region", { name: "While you were away" }));
  expect(summary.getByText(done.words)).toBeTruthy();
  expect(summary.queryByText(asks.meta.title)).toBeNull();
});

it("moves a thread into a project from its own menu", async () => {
  const moveThread = vi.fn(async () => undefined);
  shown({ moveThread });
  fireEvent.click(await screen.findByRole("button", { name: "On its own" }));
  fireEvent.click(await screen.findByRole("button", { name: "More" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Move to project…" }));
  const dialog = await screen.findByRole("dialog", { name: "Move to a project" });
  expect(within(dialog).getByRole("button", { name: "Outside projects" })).toHaveProperty("disabled", true);
  fireEvent.click(within(dialog).getByRole("button", { name: "Web shop" }));
  await waitFor(() => expect(moveThread).toHaveBeenCalledWith("alone", SAMPLE_PROJECT.id));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("gathers the files and adds the user's own", async () => {
  const addProjectFiles = vi.fn(async () => undefined);
  const file = (path: string, kind: "image" | "file") => ({ file: { path, kind, bytes: 10 }, at: "2026-12-25T09:00:00.000Z", thread: first.meta.id });
  shown({ addProjectFiles, projectFiles: async () => [file("C:\\a\\shot.png", "image"), file("C:\\a\\codes.md", "file")] });
  const side = within(await openProject());
  expect(await side.findByRole("img", { name: "shot.png" })).toBeTruthy();
  expect(side.getByText("codes.md")).toBeTruthy();
  const input = within(await side.findByRole("region", { name: "Files" })).getByTestId("attach-input");
  fireEvent.change(input, { target: { files: [new File(["x"], "prices.png")] } });
  await waitFor(() => expect(addProjectFiles).toHaveBeenCalledWith(SAMPLE_PROJECT.id, [expect.objectContaining({ path: "C:\\media\\prices.png" })]));
});

it("keeps schedules that write to the chat", async () => {
  const saveSchedule = vi.fn(async () => undefined);
  const deleteSchedule = vi.fn(async () => undefined);
  const own = { ...SAMPLE_SCHEDULE, id: "s3", inProject: SAMPLE_PROJECT.id, message: "Look at the pull requests" };
  shown({ saveSchedule, deleteSchedule, automations: async () => ({ schedules: [SAMPLE_SCHEDULE, own], watches: [] }) });
  fireEvent.click(await within(await openProject()).findByRole("button", { name: /^Schedules/ }));
  const page = await screen.findByRole("dialog", { name: "Project overview" });
  const side = within(within(page).getByRole("region", { name: "Schedules" }));
  expect(await side.findByText("Look at the pull requests")).toBeTruthy();
  expect(side.queryByText(SAMPLE_SCHEDULE.message)).toBeNull();
  fireEvent.click(side.getByRole("button", { name: "New schedule" }));
  fireEvent.change(side.getByLabelText("What to write in the chat"), { target: { value: "Sum up the week" } });
  expect(side.queryByLabelText("Provider")).toBeNull();
  fireEvent.click(side.getByRole("button", { name: "Save schedule" }));
  await waitFor(() => expect(saveSchedule).toHaveBeenCalledWith(expect.objectContaining({ inProject: SAMPLE_PROJECT.id, message: "Sum up the week", project: null })));
  fireEvent.click(await side.findByRole("button", { name: "Delete Look at the pull requests" }));
  fireEvent.click(side.getByRole("button", { name: "Confirm deleting Look at the pull requests" }));
  await waitFor(() => expect(deleteSchedule).toHaveBeenCalledWith("s3"));
});
