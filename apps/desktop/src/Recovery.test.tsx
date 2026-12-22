import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { App } from "./App";
import { ErrorBoundary } from "./components/error-boundary";
import { HealthNotice } from "./components/notices";
import type { ProjectContext } from "./contracts/ProjectContext";
import type { StorageUse } from "./contracts/StorageUse";
import { SAMPLE_ROWS } from "./fixtures/sample-sidebar";
import { SAMPLE_META } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";
import { ProjectButton } from "./pages/ProjectButton";
import { StoragePage } from "./pages/StoragePage";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("offers to undo an archive and puts the thread back", async () => {
  const restoreThread = vi.fn(async () => undefined);
  const row = SAMPLE_ROWS.find((known) => known.meta.id === "t10")!;
  render(<App api={api(undefined, { listThreads: async () => [row], restoreThread })} initial={{ kind: "new" }} />);
  fireEvent.click(await screen.findByRole("button", { name: `Archive ${row.meta.title}` }));
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  expect(restoreThread).toHaveBeenCalledWith("t10");
  await waitFor(() => expect(screen.queryByRole("button", { name: "Undo" })).toBeNull());
});

const USE: StorageUse = {
  folder: "/home/me/.harness",
  areas: [{ name: "threads", bytes: 1_500_000 }],
  unusedAdapters: 2_000_000,
  archived: [{ id: "a1", title: "Old work", project: "/code/app", createdAt: "2026-12-01T10:00:00Z", bytes: 900, folderMissing: true }],
};

it("restores an archived thread, and deletes one only after a second click", async () => {
  const calls = { restoreThread: vi.fn(async () => undefined), deleteThread: vi.fn(async () => undefined), removeUnusedAdapters: vi.fn(async () => undefined) };
  const load = vi.fn(async () => USE);
  const onThreads = vi.fn();
  render(<StoragePage api={calls} load={load} onThreads={onThreads} />);
  expect(await screen.findByText("1.5 MB")).toBeTruthy();
  expect(screen.getByText(/Its folder is gone/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Restore Old work" }));
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  expect(calls.restoreThread).toHaveBeenCalledWith("a1");
  expect(onThreads).toHaveBeenCalled();
  await waitFor(() => expect(screen.getByRole("button", { name: "Delete Old work" })).toHaveProperty("disabled", false));
  fireEvent.click(screen.getByRole("button", { name: "Delete Old work" }));
  expect(calls.deleteThread).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Delete Old work permanently" }));
  await waitFor(() => expect(calls.deleteThread).toHaveBeenCalledWith("a1"));
});

it("says why an archived thread could not be deleted", async () => {
  const deleteThread = async () => { throw new Error("Stop the thread before deleting it."); };
  render(<StoragePage api={{ deleteThread }} load={async () => USE} onThreads={() => undefined} />);
  fireEvent.click(await screen.findByRole("button", { name: "Delete Old work" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete Old work permanently" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Stop the thread");
});

it("shows a failed start and copies what a report needs", async () => {
  const writeText = vi.fn(async () => undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  render(<HealthNotice api={{ appHealth: async () => ({ problems: ["Threads are unavailable: no port"], diagnostics: "Harness 1.2.3" }) }} />);
  expect((await screen.findByRole("alert")).textContent).toContain("no port");
  fireEvent.click(screen.getByRole("button", { name: "Copy diagnostics" }));
  expect(await screen.findByText("Copied")).toBeTruthy();
  expect(writeText).toHaveBeenCalledWith("Harness 1.2.3");
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("alert")).toBeNull();
  vi.unstubAllGlobals();
});

it("keeps the rest of the window when one surface cannot draw", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  let broken = true;
  const Surface = () => {
    if (broken) throw new Error("no such field");
    return <p>Drawn</p>;
  };
  const report = vi.fn(async () => undefined);
  render(<><p>Sidebar</p><ErrorBoundary name="This thread" report={report}><Surface /></ErrorBoundary></>);
  expect(screen.getByText("Sidebar")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("no such field");
  expect(report).toHaveBeenCalledWith(expect.stringContaining("This thread: "));
  broken = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(screen.getByText("Drawn")).toBeTruthy();
});

it("tells a failed provider load from having no providers", async () => {
  const mainAgents = async () => { throw new Error("settings.json is damaged"); };
  render(<App api={api(undefined, { mainAgents })} initial={{ kind: "new" }} />);
  expect((await screen.findByText(/Could not load the providers/)).textContent).toContain("settings.json is damaged");
  expect(screen.queryByText(/No providers yet/)).toBeNull();
  expect(screen.getByRole("heading", { level: 1, name: "What should we work on?" })).toBeTruthy();
});

it("shows what a project's MCP server would run and approves exactly that", async () => {
  const server = { name: "docs", command: "npx", args: ["docs-mcp"], env: { MODE: "x" }, url: null, headers: {}, to: ["builder" as const] };
  let pending = [server];
  const context = async (): Promise<ProjectContext> => ({
    allowedProviders: [], availableProviders: [], canOverride: true, routes: [], checks: {}, guidance: {}, pendingServers: pending,
  });
  const approveProjectServers = vi.fn(async () => { pending = []; });
  render(<ProjectButton api={{ projectContext: context, projectServersWait: async () => pending.length > 0, approveProjectServers, openThreadFolder: async () => undefined }} meta={SAMPLE_META} />);
  fireEvent.click(await screen.findByRole("button", { name: /wait for approval/ }));
  const panel = await screen.findByRole("region", { name: "MCP servers to approve" });
  expect(within(panel).getByText("npx docs-mcp")).toBeTruthy();
  expect(panel.textContent).toContain("MODE=x");
  fireEvent.click(within(panel).getByRole("button", { name: "Approve these servers" }));
  expect(approveProjectServers).toHaveBeenCalledWith(SAMPLE_META.id, [server]);
  await waitFor(() => expect(screen.queryByRole("region", { name: "MCP servers to approve" })).toBeNull());
});
