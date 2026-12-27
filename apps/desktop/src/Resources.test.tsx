import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Api } from "./api";
import { App } from "./App";
import { SAMPLE_RESOURCES } from "./fixtures/sample-resources";
import { previewApi } from "./preview";

function api(overrides: Partial<Api> = {}): Api {
  return {
    ...previewApi,
    windowShell: async () => ({ glass: false, customFrame: false }),
    markThread: async () => undefined,
    archiveThread: async () => undefined,
    listThreads: async () => [],
    resources: vi.fn(async () => SAMPLE_RESOURCES),
    stopProcess: vi.fn(async () => undefined),
    ...overrides,
  };
}

const page = { kind: "activity" } as const;

afterEach(cleanup);

describe("resources page", () => {
  it("shows the total, then each thread's agents in one group (spec 66)", async () => {
    render(<App api={api()} initial={page} />);

    const total = await screen.findByLabelText("In total");
    expect(total.textContent).toContain("537 MiB");
    expect(total.textContent).toContain("52 %");
    expect(within(total).getByText("Agents").nextElementSibling?.textContent).toBe("3");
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
    expect(screen.getByText("The figures include running child processes.")).toBeTruthy();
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
    vi.useFakeTimers();
    try {
      const interval = SAMPLE_RESOURCES.sampleSeconds * 1000;
      const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(interval); });
      await act(async () => { render(<App api={calls} initial={page} />); });
      await tick();
      expect(calls.resources).toHaveBeenCalledTimes(2);
      fireEvent.click(screen.getByRole("button", { name: "General" }));
      await tick();
      expect(calls.resources).toHaveBeenCalledTimes(2);
      fireEvent.click(screen.getByRole("button", { name: "Activity" }));
      await tick();
      expect(calls.resources).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });
});

it("retains consecutive samples including missing CPU readings", async () => {
  let called = 0;
  render(<App initial={page} api={api({ resources: async () => ++called === 1 ? SAMPLE_RESOURCES : {
    ...SAMPLE_RESOURCES, rows: SAMPLE_RESOURCES.rows.map(row => ({ ...row, cpuPercent: null })),
  } })} />);
  fireEvent.click(await screen.findByRole("button", { name: "Stop Builder w1" }));
  fireEvent.click(await screen.findByText("Sample values (2)"));
  const samples = within(screen.getByRole("table", { name: "Recent usage samples" }));
  expect(samples.getByText("—")).toBeTruthy();
  expect(samples.getByText(/51\.5 %\*/)).toBeTruthy();
});

it("ignores a late reading after leaving Activity", async () => {
  let finish!: (value: typeof SAMPLE_RESOURCES) => void;
  const resources = vi.fn(async () => SAMPLE_RESOURCES).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<App api={api({ resources })} initial={page} />);
  fireEvent.click(await screen.findByRole("button", { name: "General" }));
  await screen.findByRole("heading", { name: "General" });
  fireEvent.click(screen.getByRole("button", { name: "Activity" }));
  await screen.findByText("Sample values (1)");
  await act(async () => finish({ ...SAMPLE_RESOURCES, rows: [] }));
  expect(screen.getByText("Sample values (1)")).toBeTruthy();
  expect(screen.getByLabelText("In total").textContent).toContain("537 MiB");
});
