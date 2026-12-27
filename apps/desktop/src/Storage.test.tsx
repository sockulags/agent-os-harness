import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { StorageUse } from "./contracts/StorageUse";
import type { ThreadCopy } from "./contracts/ThreadCopy";
import { StoragePage } from "./pages/StoragePage";

afterEach(cleanup);

const copy = (title: string, state: ThreadCopy["state"], reclaimable = 0): ThreadCopy =>
  ({ path: `/home/me/.harness/thread-worktrees/${title}`, thread: title, title, state, bytes: 5_000_000_000, reclaimable });
const USE: StorageUse = {
  folder: "/home/me/.harness",
  areas: [{ name: "threads", bytes: 1_500_000 }],
  unusedAdapters: 0,
  copies: [],
  archived: [{ id: "a1", title: "Old work", project: "/code/app", createdAt: "2026-12-01T10:00:00Z", bytes: 900, folderMissing: true }],
};

function show(use: Partial<StorageUse> = {}) {
  const calls = {
    restoreThread: vi.fn(async () => undefined), deleteThread: vi.fn(async () => undefined),
    freeSpace: vi.fn(async () => undefined), removeCopy: vi.fn(async () => undefined),
    copyChanges: vi.fn(async () => ({ files: ["?? notes.txt"], commits: ["abc123 Only here"], notes: [] })),
  };
  const load = vi.fn(async (): Promise<StorageUse> => ({ ...USE, ...use }));
  const onThreads = vi.fn();
  const onOpenThread = vi.fn();
  render(<StoragePage api={calls} load={load} onThreads={onThreads} onOpenThread={onOpenThread} />);
  return { calls, load, onThreads, onOpenThread };
}

it("restores an archived thread, and deletes one only after a second click", async () => {
  const { calls, load, onThreads } = show();
  expect(await screen.findByText("1.5 MB")).toBeTruthy();
  expect(screen.getByText(/Its folder is gone/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Restore Old work" }));
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  expect(calls.restoreThread).toHaveBeenCalledWith("a1");
  expect(onThreads).toHaveBeenCalled();
  await waitFor(() => expect(screen.getByRole("button", { name: "Remove Old work" })).toHaveProperty("disabled", false));
  fireEvent.click(screen.getByRole("button", { name: "Remove Old work" }));
  expect(calls.deleteThread).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Remove Old work permanently" }));
  await waitFor(() => expect(calls.deleteThread).toHaveBeenCalledWith("a1"));
});

it("says why an archived thread could not be deleted", async () => {
  const { calls } = show();
  calls.deleteThread.mockRejectedValueOnce(new Error("Stop the thread before deleting it."));
  fireEvent.click(await screen.findByRole("button", { name: "Remove Old work" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove Old work permanently" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Stop the thread");
});

it("leads with what can be freed and measures again afterwards", async () => {
  const { calls, load } = show({ unusedAdapters: 1_000_000_000, copies: [copy("done", "removable", 5_000_000_000), copy("live", "inUse")] });
  expect(await screen.findByRole("heading", { name: "6.0 GB can be freed" })).toBeTruthy();
  load.mockResolvedValue(USE);
  fireEvent.click(screen.getByRole("button", { name: "Free up space…" }));
  expect(calls.freeSpace).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Remove 6.0 GB" }));
  expect(await screen.findByRole("heading", { name: "Nothing to free" })).toBeTruthy();
  expect(calls.freeSpace).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: "Free up space…" })).toBeNull();
});

it("shows what a copy holds and asks before unsaved work goes", async () => {
  const { calls } = show({ copies: [copy("edited", "changed")] });
  fireEvent.click(await screen.findByRole("button", { name: "Show changes in edited" }));
  const changes = await screen.findByRole("region", { name: "Changes in edited" });
  expect(within(changes).getByText("New: notes.txt")).toBeTruthy();
  expect(within(changes).getByText("abc123 Only here")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remove the copy of edited" }));
  expect(calls.removeCopy).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Remove the copy of edited permanently" }));
  await waitFor(() => expect(calls.removeCopy).toHaveBeenCalledWith("/home/me/.harness/thread-worktrees/edited"));
});

it("waits for the list of changes before offering permanent removal", async () => {
  const { calls } = show({ copies: [copy("edited", "changed")] });
  let finish!: () => void;
  calls.copyChanges.mockReturnValueOnce(new Promise((resolve) => {
    finish = () => resolve({ files: ["!! .env"], commits: [], notes: [] });
  }));
  fireEvent.click(await screen.findByRole("button", { name: "Remove the copy of edited" }));
  const remove = { name: "Remove the copy of edited permanently" };
  expect(screen.queryByRole("button", remove)).toBeNull();
  expect(screen.getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", false);
  finish();
  expect(await screen.findByText("Ignored: .env")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", remove));
  expect(calls.removeCopy).toHaveBeenCalledOnce();
});

it("warns when changes cannot be checked and lets the user cancel", async () => {
  const { calls } = show({ copies: [copy("edited", "unknown")] });
  calls.copyChanges.mockRejectedValueOnce(new Error("Access denied"));
  fireEvent.click(await screen.findByRole("button", { name: "Remove the copy of edited" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Access denied");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("button", { name: "Remove the copy of edited permanently" })).toBeNull();
  expect(calls.removeCopy).not.toHaveBeenCalled();
});

it("opens the thread of a copy in use and removes a leftover at once", async () => {
  const { calls, onOpenThread } = show({ copies: [copy("live", "inUse"), copy("rest", "leftover", 5)] });
  // Neither holds unsaved work, so they come on request.
  fireEvent.click(await screen.findByRole("button", { name: "Show 2" }));
  fireEvent.click(screen.getByRole("button", { name: "Open live" }));
  expect(onOpenThread).toHaveBeenCalledWith("live");
  expect(screen.queryByRole("button", { name: "Remove the copy of live" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Remove the copy of rest" }));
  await waitFor(() => expect(calls.removeCopy).toHaveBeenCalledWith("/home/me/.harness/thread-worktrees/rest"));
});
