import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, expect, it, vi } from "vitest";

import type { ThreadRow } from "./contracts/ThreadRow";
import { SAMPLE_ROWS } from "./fixtures/sample-sidebar";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";
import { FolderInMenu } from "./fixtures/threadMenu";
import { isThreadCopy, recentProjects } from "./lib/project";
import { FolderPicker } from "./pages/FolderPicker";
import { ProjectGit } from "./pages/ProjectGit";

const PROJECT = "C:\\code\\forms";
const COPY = "C:\\Users\\me\\.harness\\thread-worktrees\\thread-18f-876c-0";
const row = (id: string, project: string, origin?: string): ThreadRow => ({
  ...SAMPLE_ROWS[0]!, meta: { ...SAMPLE_META, id, title: id, project }, ...(origin ? { origin } : {}),
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it("counts a copy as the project it came from and never as its own", () => {
  expect(recentProjects([row("copy", COPY, PROJECT), row("main", PROJECT)])).toEqual([PROJECT]);
  expect(recentProjects([row("lost", COPY)])).toEqual([]);
  expect(isThreadCopy("/home/me/.harness/thread-worktrees/thread-1/src")).toBe(true);
  expect(isThreadCopy("C:\\code\\thread-worktrees")).toBe(false);
});

it("leaves a copy saved by an earlier version out of the picker", () => {
  localStorage.setItem("harness.projectFolders", JSON.stringify([COPY, PROJECT]));
  render(<FolderPicker value={null} composer={createRef()} recent={[]} onChange={vi.fn()} listFolders={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Choose a folder" }));
  expect(screen.getAllByRole("option").map((option) => option.title)).toEqual([PROJECT]);
});

it("says what is open in each folder, and that something failed", async () => {
  const pull = (number: number, blocked: string | null) => ({ number, title: "Forms", blocked, url: "" });
  const folderPulls = vi.fn(async () => ({ main: { name: "", path: PROJECT, repository: "me/forms", problem: null, pulls: [pull(1, "Checks failed"), pull(2, null)] } }));
  render(<ProjectGit api={api(SAMPLE_THREAD, { folderPulls, gitProject: vi.fn() })} rows={[row("main", PROJECT), row("other", "C:\\code\\other")]} restore={false} onPrepare={vi.fn()} />);
  expect(folderPulls).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Pull requests and issues" }));
  expect(await screen.findByText("2 open", { exact: false })).toBeTruthy();
  expect(screen.getByText(/1 failed/)).toBeTruthy();
  expect(folderPulls).toHaveBeenCalledWith(["main", "other"]);
});

it("lists a copy's thread under its project", () => {
  const backend = api(SAMPLE_THREAD, { gitProject: vi.fn() });
  render(<ProjectGit api={backend} rows={[row("copy", COPY, PROJECT), row("main", PROJECT), row("other", "C:\\code\\other")]} restore={false} onPrepare={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Pull requests and issues" }));
  expect(screen.getAllByRole("listitem").map((item) => item.querySelector("button")?.title)).toEqual([PROJECT, "C:\\code\\other"]);
});

it("names the project in the thread menu", async () => {
  render(<FolderInMenu api={{ openThreadFolder: vi.fn() }} meta={{ ...SAMPLE_META, project: COPY }} origin={PROJECT} />);
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  expect(await screen.findByRole("menuitem", { name: "Folder forms" })).toBeTruthy();
});
