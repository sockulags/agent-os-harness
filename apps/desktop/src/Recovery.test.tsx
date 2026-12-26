import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { App } from "./App";
import { ErrorBoundary } from "./components/error-boundary";
import { HealthNotice } from "./components/notices";
import type { ProjectContext } from "./contracts/ProjectContext";
import { SAMPLE_ROWS } from "./fixtures/sample-sidebar";
import { SAMPLE_META } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";
import { FolderInMenu, pickInThreadMenu } from "./fixtures/threadMenu";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("offers to undo an archive and puts the thread back", async () => {
  const restoreThread = vi.fn(async () => undefined);
  const row = SAMPLE_ROWS.find((known) => known.meta.id === "t10")!;
  render(<App api={api(undefined, { listThreads: async () => [row], restoreThread })} initial={{ kind: "new" }} />);
  fireEvent.click(await screen.findByRole("button", { name: `More for ${row.meta.title}` }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Archive" }));
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  expect(restoreThread).toHaveBeenCalledWith("t10");
  await waitFor(() => expect(screen.queryByRole("button", { name: "Undo" })).toBeNull());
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
  render(<FolderInMenu api={{ projectContext: context, projectServersWait: async () => pending.length > 0, approveProjectServers, openThreadFolder: async () => undefined }} meta={SAMPLE_META} />);
  await screen.findByRole("button", { name: /wait for approval/ });
  await pickInThreadMenu(/Needs approval/);
  const panel = await screen.findByRole("region", { name: "MCP servers to approve" });
  expect(within(panel).getByText("npx docs-mcp")).toBeTruthy();
  expect(panel.textContent).toContain("MODE=x");
  fireEvent.click(within(panel).getByRole("button", { name: "Approve these servers" }));
  expect(approveProjectServers).toHaveBeenCalledWith(SAMPLE_META.id, [server]);
  await waitFor(() => expect(screen.queryByRole("region", { name: "MCP servers to approve" })).toBeNull());
});
