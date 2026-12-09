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
  it("lists Harness and each agent with provider, thread, memory and CPU", async () => {
    render(<App api={api()} initial={page} />);

    const table = await screen.findByRole("table", { name: "Processes" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((row) => row.firstChild?.textContent)).toEqual([
      "Harness pid 4120",
      "main agent pid 5230",
      "builder w1 pid 5388",
      "reviewer w2 pid 5402",
    ]);
    expect(rows[2]?.textContent).toContain("codex");
    expect(rows[2]?.textContent).toContain("94 MB");
    expect(rows[2]?.textContent).toContain("38 %");
    expect(rows[3]?.textContent).toContain("…");
    expect(rows[1]?.textContent).toContain("Why does the address form lose the postcode?");
    expect(within(rows[0] as HTMLElement).queryByRole("button")).toBeNull();
    expect(screen.getByText(/sampled every 2 s/)).toBeTruthy();
  });

  it("stops a worker or a main agent and samples again", async () => {
    const calls = api();
    render(<App api={calls} initial={page} />);

    fireEvent.click(await screen.findByRole("button", { name: "Stop builder w1" }));
    expect(calls.stopProcess).toHaveBeenCalledWith("t-20261208-0001", "w1");
    fireEvent.click(screen.getByRole("button", { name: "Stop main agent" }));
    expect(calls.stopProcess).toHaveBeenCalledWith("t-20261208-0001", null);
    await waitFor(() => expect(calls.resources).toHaveBeenCalledTimes(3));
  });

  it("samples only while the page is open", async () => {
    const calls = api();
    render(<App api={calls} initial={page} />);

    await screen.findByRole("table", { name: "Processes" });
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const before = vi.mocked(calls.resources).mock.calls.length;
    await screen.findByRole("heading", { name: "Settings" });
    expect(vi.mocked(calls.resources).mock.calls.length).toBe(before);
  });
});
