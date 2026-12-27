import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Api } from "@/api";
import { SAMPLE_PROJECT, SAMPLE_PROJECT_ROWS } from "@/fixtures/sample-projects";
import { openOverview, showProject } from "@/fixtures/projectView";

beforeEach(() => localStorage.clear());
afterEach(cleanup);

async function overview(overrides: Partial<Api>) {
  showProject(overrides, SAMPLE_PROJECT, SAMPLE_PROJECT_ROWS);
  return openOverview("Memory");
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
