import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Api } from "./api";
import { App } from "./App";
import { SAMPLE_RESOURCES } from "./fixtures/sample-resources";
import { previewApi } from "./preview";

function api(overrides: Partial<Api> = {}): Api {
  return {
    ...previewApi,
    windowShell: async () => ({ glass: false, customFrame: false }),
    renameThread: async () => undefined,
    markThread: async () => undefined,
    pinThread: async () => undefined,
    archiveThread: async () => undefined,
    stopThread: async () => undefined,
    openThreadFolder: async () => undefined,
    listThreads: async () => [],
    resources: vi.fn(async () => SAMPLE_RESOURCES),
    stopProcess: vi.fn(async () => undefined),
    ...overrides,
  };
}

const page = { kind: "resources" } as const;

afterEach(cleanup);

describe("resources page", () => {
  it("shows the total, then each thread's agents in one group (spec 66)", async () => {
    render(<App api={api()} initial={page} />);

    const total = await screen.findByLabelText("In total");
    expect(total.textContent).toContain("537 MiB");
    expect(total.textContent).toContain("52 %");
    expect(total.textContent).toContain("3");
    const thread = screen.getByRole("region", { name: "Why does the address form lose the postcode?" });
    const rows = within(thread).getAllByRole("listitem");
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual(["Main agent", "Builder w1", "Reviewer w2"]);
    expect(rows[1]?.textContent).toContain("Codex");
    expect(rows[1]?.textContent).toContain("94 MiB");
    expect(rows[1]?.textContent).toContain("38 %");
    expect(rows[2]?.textContent).toContain("…");
    // No process ids and no row for Agent OS itself.
    expect(screen.queryByText(/pid/)).toBeNull();
  });

  it("identifies private memory and agent children on Windows", async () => {
    const resources = async () => ({ ...SAMPLE_RESOURCES, privateAgentTrees: true });
    render(<App api={api({ resources })} initial={page} />);
    expect(await screen.findByText("Private memory")).toBeTruthy();
    expect(screen.getByText("Agent figures include running child processes.")).toBeTruthy();
  });

  it("stops a worker or a main agent and samples again", async () => {
    const calls = api();
    render(<App api={calls} initial={page} />);

    fireEvent.click(await screen.findByRole("button", { name: "Stop Builder w1" }));
    expect(calls.stopProcess).toHaveBeenCalledWith("t-20261208-0001", "w1");
    fireEvent.click(screen.getByRole("button", { name: "Stop Main agent" }));
    expect(calls.stopProcess).toHaveBeenCalledWith("t-20261208-0001", null);
    await waitFor(() => expect(calls.resources).toHaveBeenCalledTimes(3));
  });

  it("samples only while the page is open", async () => {
    const calls = api();
    render(<App api={calls} initial={page} />);

    await screen.findByLabelText("In total");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const before = vi.mocked(calls.resources).mock.calls.length;
    await screen.findByRole("heading", { name: "Settings" });
    expect(vi.mocked(calls.resources).mock.calls.length).toBe(before);
  });
});

describe("optional CrabOS queue", () => {
  it("stays hidden without the external runtime", async () => {
    const calls = api({ crabQueue: vi.fn(async () => null) });
    render(<App api={calls} initial={page} />);
    await waitFor(() => expect(calls.crabQueue).toHaveBeenCalledOnce());
    expect(screen.queryByRole("region", { name: "CrabOS" })).toBeNull();
  });

  it("confirms by job ID, leaves interrupted jobs alone and refreshes on request", async () => {
    const id = "a".repeat(32);
    const jobs = [
      { id, pid: 426, usage: { processes: 3, peak_mib: 412, cpu_ms: 820 }, label: "Build", postgres: true, state: "running" as const },
      { id: "b".repeat(32), label: "Tests", pid: 478, usage: null, postgres: false, state: "stale" as const },
    ];
    const calls = api({
      crabQueue: vi.fn(async () => ({version: 1, limit: 2, jobs: [...jobs]})),
      cancelCrabJob: vi.fn(async () => { jobs.shift(); }),
    });
    render(<App api={calls} initial={page} />);
    const region = within(await screen.findByRole("region", { name: "CrabOS" }));
    expect(region.getByText(/1 running/)).toBeTruthy();
    expect(region.getByText(/PID 426 · PostgreSQL/)).toBeTruthy();
    expect(region.getByText(/3 processes · 412 MiB peak · 0.82 s CPU/)).toBeTruthy();
    expect(region.queryByRole("button", { name: /Stop Tests/ })).toBeNull();
    fireEvent.click(region.getByRole("button", { name: /Stop Build/ }));
    fireEvent.click(region.getByRole("button", { name: "Keep" }));
    expect(calls.cancelCrabJob).not.toHaveBeenCalled();
    fireEvent.click(region.getByRole("button", { name: /Stop Build/ }));
    fireEvent.click(region.getByRole("button", { name: "Confirm stop" }));
    await region.findByText(/0 running/);
    expect(calls.cancelCrabJob).toHaveBeenCalledWith(id);
    fireEvent.click(region.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(calls.crabQueue).toHaveBeenCalledTimes(3));
  });
});
