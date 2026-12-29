import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { ImportPreview } from "./contracts/ImportPreview";
import { sampleBackup } from "./fixtures/sample-backup";
import { BackupPage } from "./pages/BackupPage";
import { FolderTrouble, useFolderTrouble } from "./pages/ComposerLine";
import { remoteApi } from "./remote/api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show() {
  const sample = sampleBackup.backup!;
  const backup = { check: vi.fn(sample.check), save: vi.fn(sample.save), open: vi.fn(sample.open), import: vi.fn(sample.import), cancel: vi.fn(sample.cancel) };
  const onThreads = vi.fn();
  return { backup, onThreads, ...render(<BackupPage backup={backup} onThreads={onThreads} />) };
}
const press = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));

it("says what the file holds and lacks before it is saved, and what was skipped after", async () => {
  const { backup } = show();
  await press("Export…");
  expect(await screen.findByText("The file is not encrypted.")).toBeTruthy();
  expect(screen.getByText(/token use/)).toBeTruthy();
  expect(screen.getByRole("list", { name: "Working copies with changes" }).textContent).toContain("Fix the address form");
  expect(screen.getByRole("list", { name: "Folders of threads without a folder" }).textContent).toContain("Plan the holiday");
  expect(backup.save).not.toHaveBeenCalled();
  // Closing the file dialog leaves the page as it was.
  backup.save.mockResolvedValueOnce(null);
  await press("Choose where to save");
  await waitFor(() => expect(screen.getByRole("button", { name: "Choose where to save" })).toHaveProperty("disabled", false));
  await press("Choose where to save");
  expect(await screen.findByText(/Saved 42 conversations/)).toBeTruthy();
  expect(screen.getByText(/Old test/)).toBeTruthy();
});

it("keeps this computer's data unless the user chooses the backup's", async () => {
  const { backup, onThreads } = show();
  await press("Import…");
  const heading = await screen.findByRole("heading", { name: "What to import" });
  await waitFor(() => expect(heading === document.activeElement).toBe(true));
  expect(screen.getByText(/4 are here already and stay as they are/)).toBeTruthy();
  expect(backup.import).not.toHaveBeenCalled();
  await press("Import");
  expect(await screen.findByText(/38 conversations added/)).toBeTruthy();
  expect(backup.import).toHaveBeenCalledWith({ settings: false, guarded: false, preferences: false, schedules: false, skills: false });
  expect(screen.getByText(/before-import/)).toBeTruthy();
  expect(onThreads).toHaveBeenCalled();
});

it("shows the settings that need approval and takes them only when they are ticked", async () => {
  const { backup } = show();
  await press("Import…");
  const group = await screen.findByRole("group", { name: "Settings that need your approval" });
  expect(group.textContent).toContain("githubIssues: allow");
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getAllByRole("radio", { name: "Use the backup’s" })[0]!);
  backup.import.mockRejectedValueOnce(new Error("Work is still running."));
  await press("Import");
  expect((await screen.findByRole("alert")).textContent).toContain("still running");
  // The choices are still there for a second try.
  await press("Import");
  await waitFor(() => expect(backup.import).toHaveBeenCalledTimes(2));
  expect(backup.import).toHaveBeenLastCalledWith({ settings: true, guarded: true, preferences: false, schedules: false, skills: false });
});

it("lets go of the backup on cancel, on closing, and when it was refused", async () => {
  const { backup, unmount } = show();
  await press("Import…");
  await press("Cancel");
  expect(backup.cancel).toHaveBeenCalledTimes(1);
  backup.open.mockRejectedValueOnce(new Error("Harness does not accept this backup."));
  await press("Import…");
  expect((await screen.findByRole("alert")).textContent).toContain("does not accept");
  let finish = (_: ImportPreview | null) => {};
  backup.open.mockReturnValueOnce(new Promise((done) => { finish = done; }));
  await press("Import…");
  unmount();
  expect(backup.cancel).toHaveBeenCalledTimes(2);
  finish(await sampleBackup.backup!.open());
  await waitFor(() => expect(backup.cancel).toHaveBeenCalledTimes(3));
});

it("is not offered on a phone, whatever its platform says", () => {
  vi.stubGlobal("navigator", { platform: "Win32" });
  const host = { call: vi.fn(), upload: vi.fn(), put: vi.fn(), listenTo: vi.fn(), source: vi.fn() };
  const api = remoteApi({ host, onReconnect: vi.fn() } as unknown as Parameters<typeof remoteApi>[0]);
  expect(api.backup).toBeUndefined();
});

function Folder({ look }: { look(path: string): Promise<string | null> }) {
  const trouble = useFolderTrouble("C:\\code\\app", look);
  return trouble && <FolderTrouble text={trouble} project={"C:\\code\\app"} />;
}

it("says why a thread's folder cannot be used, and stops once it can", async () => {
  const look = vi.fn(async (path: string): Promise<string | null> => `${path} is not on this computer.`);
  render(<Folder look={look} />);
  expect((await screen.findByRole("status", { name: "Project folder" })).textContent).toBe("app is not on this computer.");
  look.mockResolvedValue(null);
  fireEvent.focus(window);
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
});

it("says nothing about the folder when it could not ask", async () => {
  const look = vi.fn(async () => { throw new Error("The connection was lost."); });
  render(<Folder look={look} />);
  await act(async () => undefined);
  expect(look).toHaveBeenCalledOnce();
  expect(screen.queryByRole("status")).toBeNull();
});
