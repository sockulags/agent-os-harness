import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { App } from "./App";
import type { GraphNode } from "./contracts/GraphNode";
import type { WorkerRow } from "./contracts/WorkerRow";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";
import { overview } from "./pages/work-status";

const failed: WorkerRow = {
  ...SAMPLE_THREAD.workers[0]!, state: "failed", report: "Limit reached", canRestart: true, group: "build",
};
const previous = { ...failed, previousAttempt: true, canRestart: false };
const base = { ...SAMPLE_THREAD, workers: [previous], subagents: [], plan: [] };
const thread = { kind: "thread", id: SAMPLE_META.id } as const;

function graph(status: string, owner: string | null = null): GraphNode[] {
  return [
    { task: { id: "build", text: "Build", dependsOn: [], status: null }, status, owner, waiting: [], retry: status === "failed" },
    { task: { id: "check", text: "Check", dependsOn: ["build"], status: null }, status: status === "completed" ? "pending" : "blocked",
      owner: null, waiting: status === "completed" ? [] : ["build"], retry: false },
  ];
}

afterEach(() => { cleanup(); localStorage.clear(); });

it("shows the lead's result in the overview and chip and keeps failed attempts inspectable", async () => {
  render(<App api={api({ ...base, graph: graph("completed") })} initial={thread} />);
  const chip = await screen.findByRole("button", { name: "Details: Work overview, 1 of 2 steps done" });
  expect(chip.textContent).toBe("Details");
  const card = within(screen.getByRole("region", { name: "Workers" }));
  expect(card.getByText("1 of 2 steps done")).toBeTruthy();
  const task = card.getByText("Build").closest("li")!;
  expect(within(task).getByRole("img", { name: "done" })).toBeTruthy();
  expect(card.queryByText(/Waiting for build/)).toBeNull();
  const toggle = card.getByText("Previous attempts · 1");
  expect(toggle.closest("details")?.open).toBe(false);
  fireEvent.click(toggle);
  fireEvent.click(card.getByRole("button", { name: "Show builder w1 on codex" }));
  expect(card.getByText("Limit reached")).toBeTruthy();
  expect(card.queryByRole("button", { name: /Run w1 again|Try build again/ })).toBeNull();
  expect(card.queryByRole("img", { name: "stuck" })).toBeNull();
});

it("shows an unresolved failure and a waiting dependency, then counts only current work", () => {
  expect(overview({ ...base, workers: [failed], graph: graph("failed", failed.id) })).toMatchObject({
    dots: ["stuck", "blocked"], done: 0, attention: ", worker failed",
  });
  expect(overview({ ...base, graph: graph("in_progress") })).toMatchObject({
    dots: ["working", "blocked"], done: 0, attention: "",
  });
  const retry = { ...failed, id: "w2", state: "queued" as const };
  expect(overview({ ...base, workers: [previous, retry], graph: graph("queued", retry.id) })).toMatchObject({
    dots: ["queued", "blocked"], done: 0, attention: "",
  });
  expect(overview({ ...base, workers: [previous, { ...retry, state: "done" }] })).toMatchObject({
    dots: ["done"], progress: "1 of 1 step done", attention: "",
  });
  expect(overview({ ...base, workers: [failed, { ...retry, state: "done" }] })).toMatchObject({
    dots: ["stuck"], progress: "0 of 1 step done", attention: ", worker failed",
  });
});

it("distinguishes stopped work from errors and excludes playbook labels in the narrow count", () => {
  expect(overview({ ...base, workers: [{ ...failed, state: "stopped" }], graph: graph("stopped", failed.id) })).toMatchObject({
    dots: ["stopped", "blocked"], attention: "",
  });
  expect(overview({ ...base, plan: [
    { text: "playbooks/intro.md", status: "completed" },
    { text: "Read", status: "completed" }, { text: "Check", status: "inProgress" },
  ] })).toMatchObject({ dots: ["done", "working"], progress: "1 of 2 steps done" });
  expect(overview({ ...base, subagents: [{ id: "native", title: "Native", status: "stopped" }] })).toMatchObject({
    dots: ["stopped"], attention: "",
  });
});

it("reports the active worker from the same steps as the count, even with a separate plan", () => {
  expect(overview(SAMPLE_THREAD)).toMatchObject({ current: "Review the fix", progress: "1 of 2 steps done" });
  expect(overview({ ...SAMPLE_THREAD, workers: SAMPLE_THREAD.workers.map(w => ({ ...w, state: "done" })) }).current).toBeNull();
});

it("counts actual agents but never background commands as plan steps", () => {
  const command = { id: "task:server", title: "pnpm dev", status: "inProgress" as const };
  const helper = { id: "agent", title: "Review", status: "inProgress" as const };
  expect(overview({ ...base, subagents: [command] }).dots).toEqual([]);
  expect(overview({ ...base, subagents: [command, helper] })).toMatchObject({
    dots: ["working"], current: "Review", subagents: [helper],
  });
});
