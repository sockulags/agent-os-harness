import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { App } from "@/App";
import type { Api } from "@/api";
import { SAMPLE_PROJECT, SAMPLE_PROJECT_ROWS } from "@/fixtures/sample-projects";
import { SAMPLE_META, SAMPLE_THREAD } from "@/fixtures/sample-thread";
import { api } from "@/fixtures/threadApi";

beforeEach(() => localStorage.clear());
afterEach(cleanup);

async function overview(overrides: Partial<Api>) {
  render(<App api={api(SAMPLE_THREAD, {
    listThreads: async () => SAMPLE_PROJECT_ROWS,
    listProjects: async () => ({ projects: [SAMPLE_PROJECT], turnLimit: 20 }),
    threadView: async (id) => ({ ...SAMPLE_THREAD, workers: [], plan: [], subagents: [], turnRunning: false, meta: SAMPLE_PROJECT_ROWS.find(({ meta }) => meta.id === id)?.meta ?? SAMPLE_META }),
    ...overrides,
  })} />);
  fireEvent.click(await within(await screen.findByRole("region", { name: "Projects" })).findByRole("button", { name: /^Web shop/ }));
  const side = await screen.findByRole("complementary", { name: "Project" });
  fireEvent.click(await within(side).findByRole("button", { name: /^Memory/ }));
  return screen.findByRole("dialog", { name: "Project overview" });
}

it("shows who saved each memory and removes one after a second click", async () => {
  const editProjectMemory = vi.fn(async () => undefined);
  const page = await overview({ editProjectMemory });
  const [mine, agents] = SAMPLE_PROJECT.memory as [string, string];
  const memory = within(page).getByRole("region", { name: "Memory" });
  expect(within(memory).getByRole("button", { name: mine })).toBeTruthy();
  expect(within(memory).getByRole("button", { name: new RegExp(`^${agents}.*Saved by the agent`) })).toBeTruthy();
  fireEvent.click(within(memory).getByRole("button", { name: `Remove ${agents}` }));
  expect(editProjectMemory).not.toHaveBeenCalled();
  fireEvent.click(within(memory).getByRole("button", { name: `Confirm: remove ${agents}` }));
  await waitFor(() => expect(editProjectMemory).toHaveBeenCalledWith(SAMPLE_PROJECT.id, agents, null));
});

it("deletes the project's own files and only takes others off the list", async () => {
  const removeProjectFile = vi.fn(async () => undefined);
  const file = (path: string) => ({ file: { path, kind: "file" as const, bytes: 10 }, at: "2026-12-25T09:00:00.000Z", thread: null });
  const page = await overview({ removeProjectFile, projectFiles: async () => [file("C:\\h\\project-files\\p1\\prices.csv"), file("C:\\code\\notes.md")] });
  const files = within(page).getByRole("region", { name: "Files" });
  expect(await within(files).findByRole("button", { name: "Remove notes.md" })).toBeTruthy();
  fireEvent.click(within(files).getByRole("button", { name: "Delete prices.csv" }));
  fireEvent.click(within(files).getByRole("button", { name: "Confirm: delete prices.csv" }));
  await waitFor(() => expect(removeProjectFile).toHaveBeenCalledWith(SAMPLE_PROJECT.id, "C:\\h\\project-files\\p1\\prices.csv"));
});

it("shows what the agent is told", async () => {
  const page = await overview({ projectPrompt: async () => "You lead this project." });
  const summary = within(page).getByText("Everything the agent is told");
  summary.closest("details")!.open = true;
  fireEvent(summary.closest("details")!, new Event("toggle"));
  expect(await within(page).findByText("You lead this project.")).toBeTruthy();
});
