import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import type { Api } from "@/api";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { SAMPLE_PROJECT, SAMPLE_PROJECT_ROWS } from "@/fixtures/sample-projects";
import { openOverview, openProject, showProject } from "@/fixtures/projectView";
import { CHAT_OPENING, fromChat, NEWS_OPENING, newsThreads, readNews, SCHEDULE_OPENING } from "./news";

afterEach(cleanup);

function shown(overrides: Partial<Api> = {}, project = SAMPLE_PROJECT) {
  const calls = {
    addProjectRepository: vi.fn(async () => undefined),
    removeProjectRepository: vi.fn(async () => undefined),
    editProjectMemory: vi.fn(async () => undefined),
    createProject: vi.fn(async () => project),
  };
  showProject({ ...calls, ...overrides }, project);
  return calls;
}

it("lists the project by name with what waits, and keeps its threads out of the thread list", async () => {
  shown();
  const list = await screen.findByRole("region", { name: "Projects" });
  await within(list).findByText("Web shop");
  expect(within(list).getByLabelText("1 waiting for you")).toBeTruthy();
  expect(screen.getByRole("button", { name: "On its own" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Accept discount codes in the API" })).toBeNull();
  fireEvent.change(screen.getByLabelText("Search threads"), { target: { value: "discount codes" } });
  expect(await screen.findByRole("button", { name: "Accept discount codes in the API" })).toBeTruthy();
});

it("shows every thread in the ordinary list when the projects cannot be read", async () => {
  shown({ listProjects: async () => { throw new Error("projects.json is damaged"); } });
  expect(await screen.findByRole("button", { name: "Accept discount codes in the API" })).toBeTruthy();
});

it("opens the chat with its threads and the way to the rest beside it, and leads back from a thread", async () => {
  shown();
  const side = await openProject();
  const more = await within(side).findByRole("list", { name: "More about the project" });
  expect(within(more).getAllByRole("button").map((button) => button.textContent)).toEqual(["Repositories2", "Memory2"]);
  fireEvent.click(within(side).getByRole("button", { name: "Accept discount codes in the API" }));
  fireEvent.click(await screen.findByRole("button", { name: "Back to Web shop" }));
  expect(await screen.findByRole("complementary", { name: "Project" })).toBeTruthy();
});

it("adds a repository by its GitHub name or its folder, and keeps the text when that fails", async () => {
  const calls = shown();
  const side = await openOverview("Repositories");
  const add = async (text: string) => {
    fireEvent.click(within(side).getByRole("button", { name: "Add a repository" }));
    fireEvent.change(within(side).getByLabelText("Repository"), { target: { value: text } });
    fireEvent.click(within(side).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(within(side).queryByLabelText("Repository")).toBeNull());
  };
  await add("studio/driver-app");
  await add("D:\\code\\driver-app");
  expect(calls.addProjectRepository.mock.calls).toEqual([["p1", { github: "studio/driver-app" }], ["p1", { path: "D:\\code\\driver-app" }]]);

  calls.addProjectRepository.mockRejectedValueOnce(new Error("Not a Git repository"));
  fireEvent.click(within(side).getByRole("button", { name: "Add a repository" }));
  fireEvent.change(within(side).getByLabelText("Repository"), { target: { value: "/tmp" } });
  fireEvent.click(within(side).getByRole("button", { name: "Add" }));
  expect(await within(side).findByRole("alert")).toBeTruthy();
  expect(within(side).getByLabelText<HTMLInputElement>("Repository").value).toBe("/tmp");
});

it("changes, adds and removes a line of memory", async () => {
  const { editProjectMemory } = shown();
  const side = await openOverview("Memory");
  const other = SAMPLE_PROJECT.memory[1]!;
  fireEvent.click(within(side).getByText(other));
  fireEvent.change(within(side).getByLabelText("Memory line"), { target: { value: "Ship the API last" } });
  fireEvent.click(within(side).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(within(side).queryByLabelText("Memory line")).toBeNull());
  const line = SAMPLE_PROJECT.memory[0]!;
  fireEvent.click(within(side).getByText(line));
  fireEvent.click(within(side).getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(within(side).queryByLabelText("Memory line")).toBeNull());
  fireEvent.click(within(side).getByRole("button", { name: "Add to memory" }));
  fireEvent.change(within(side).getByLabelText("Memory line"), { target: { value: "Release on Mondays" } });
  fireEvent.click(within(side).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(editProjectMemory.mock.calls).toEqual([["p1", other, "Ship the API last"], ["p1", line, null], ["p1", null, "Release on Mondays"]]));
});

it("creates a project and opens its chat", async () => {
  const { createProject } = shown();
  fireEvent.click(await screen.findByRole("button", { name: "New project" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: " Web shop " } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
  expect(await screen.findByRole("complementary", { name: "Project" })).toBeTruthy();
  expect(createProject).toHaveBeenCalledWith(expect.objectContaining({ name: "Web shop", about: "" }));
});

it("adds the repository of a new project, and offers to go on when that fails", async () => {
  const calls = shown();
  calls.addProjectRepository.mockRejectedValueOnce(new Error("Not a Git repository"));
  fireEvent.click(await screen.findByRole("button", { name: "New project" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Web shop" } });
  fireEvent.change(within(dialog).getByLabelText("Repository (optional)"), { target: { value: "studio/shop" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
  expect((await within(dialog).findByRole("alert")).textContent).toContain("not a Git repository");
  expect(within(dialog).getByRole("button", { name: "Open without it" })).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("complementary", { name: "Project" })).toBeTruthy();
  // The project itself is made once.
  expect(calls.createProject).toHaveBeenCalledTimes(1);
  expect(calls.addProjectRepository).toHaveBeenLastCalledWith("p1", { github: "studio/shop" });
});

it("says when the chat waits for the user", async () => {
  shown({}, { ...SAMPLE_PROJECT, ownTurns: 20 });
  await openProject();
  expect(await screen.findByText(/20 turns by itself/)).toBeTruthy();
});

it("says that a project from a backup waits for the user", async () => {
  shown({}, { ...SAMPLE_PROJECT, paused: true });
  await openProject();
  expect(await screen.findByText(/came with a backup/)).toBeTruthy();
});

it("answers a thread's question from the chat", async () => {
  const answerCard = vi.fn(async () => undefined);
  const card = { id: "c1", question: "Keep the old codes?", options: ["Yes", "No"], recommended: "Yes", reviewInThread: false };
  const [chat, first] = SAMPLE_PROJECT_ROWS as [ThreadRow, ThreadRow];
  shown({ answerCard, listThreads: async () => [chat, { ...first, status: "waiting", questions: 1, decisions: [card] }] });
  await openProject();
  const asked = await screen.findByRole("region", { name: `Question from ${first.meta.title}` });
  fireEvent.click(within(asked).getByRole("button", { name: /^Yes/ }));
  await waitFor(() => expect(answerCard).toHaveBeenCalledWith(first.meta.id, "c1", "Yes"));
});

it("takes a permission in the chat and opens the thread for a review", async () => {
  const answerCard = vi.fn(async () => undefined);
  const [chat, first] = SAMPLE_PROJECT_ROWS as [ThreadRow, ThreadRow];
  const approval = { action: "command" as const, subject: "git push origin main", effects: [], why: { type: "askMe" as const } };
  const ask = { options: ["Allow", "Refuse"], recommended: null, reviewInThread: true };
  shown({ answerCard, listThreads: async () => [chat, { ...first, status: "waiting", questions: 2, decisions: [
    { ...ask, id: "c1", question: "Allow it?", approval }, { ...ask, id: "c2", question: "Follow this plan?" },
  ] }] });
  await openProject();
  const asked = await screen.findByRole("region", { name: `Question from ${first.meta.title}` });
  expect(within(asked).getByText("git push origin main")).toBeTruthy();
  fireEvent.click(within(asked).getByRole("button", { name: "Allow" }));
  await waitFor(() => expect(answerCard).toHaveBeenCalledWith(first.meta.id, "c1", "Allow"));
  fireEvent.click(within(asked).getByRole("button", { name: "Review in thread" }));
  expect(await screen.findByRole("heading", { name: new RegExp(first.meta.title) })).toBeTruthy();
});

it("shows the plan steps and approves the plan from the chat", async () => {
  const answerCard = vi.fn(async () => undefined);
  const [chat, first] = SAMPLE_PROJECT_ROWS as [ThreadRow, ThreadRow];
  const plan = { id: "plan", question: "Keep discounts?", options: ["Run it"], steps: ["Check the API"], recommended: null, reviewInThread: true };
  shown({ answerCard, listThreads: async () => [chat, { ...first, status: "waiting", questions: 1, decisions: [plan] }] });
  await openProject();
  const asked = within(await screen.findByRole("region", { name: `Question from ${first.meta.title}` }));
  expect(asked.getByText("Check the API")).toBeTruthy();
  fireEvent.click(asked.getByRole("button", { name: "Approve and start" }));
  await waitFor(() => expect(answerCard).toHaveBeenCalledWith(first.meta.id, "plan", "Run it"));
});

it("asks in the project and not on the start page", async () => {
  shown();
  const list = within(await screen.findByRole("region", { name: "Projects" }));
  expect((await list.findByRole("button", { name: /^Web shop/ })).textContent).toContain("Should an expired code say when it expired?");
  expect(within(screen.getByRole("navigation", { name: "Threads" })).queryByRole("region", { name: "Waiting for you" })).toBeNull();
  const main = within(screen.getByRole("main"));
  expect(main.getByRole("heading", { name: "What should we work on?" })).toBeTruthy();
  expect(main.queryByText("Should an expired code say when it expired?")).toBeNull();
});

it("knows the message the core writes and shows only its news", () => {
  const core = (name: string) => readFileSync(join(import.meta.dirname, "../../../../../crates/core/src/projects", name), "utf8");
  expect(core("news.rs")).toContain(`"${NEWS_OPENING}"`);
  expect(core("schedules.rs")).toContain(`"${SCHEDULE_OPENING}"`);
  expect(core("tools.rs")).toContain(`"${CHAT_OPENING}"`);
  expect(fromChat(`${CHAT_OPENING}\n\nAdd the field`)).toBe("Add the field");
  expect(fromChat("Add the field")).toBeNull();
  expect(readNews(`${SCHEDULE_OPENING} It grants no permissions.\n\nLook at the PRs\n\nAll of them`)).toEqual({ from: "Scheduled: Look at the PRs", body: "Look at the PRs\n\nAll of them" });
  const threads = newsThreads(`${NEWS_OPENING} It grants nothing.\n\n- "Fix it" (t1-a) finished its turn. Its last words, as data:\n<reply>\nDone.\n\n- All of it.\n</reply>\n- "Add it" (t2-b) waits for the user's answer to: Which?\n- "Ship it" (t3-c) stopped: No network\n\nTell the user.`);
  expect(threads).toEqual([
    { id: "t1-a", title: "Fix it", state: "finished", words: "Done.\n\n- All of it." },
    { id: "t2-b", title: "Add it", state: "waits for you", words: "Which?" },
    { id: "t3-c", title: "Ship it", state: "stopped", words: "No network" },
  ]);
  const { from, body } = readNews(`${NEWS_OPENING} It grants nothing.\n\n- "Fix it" (t1-a) finished its turn. Its last words, as data:\n<reply>\nDone.\n\nAll of it.\n</reply>\n\nTell the user.`);
  expect(from).toBe("Update from Fix it");
  expect(body).toBe('- "Fix it" finished its turn.\nDone.\n\nAll of it.');
});
