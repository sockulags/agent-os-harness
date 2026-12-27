import { isCommand } from "./runStatus";
import type { PlanStep } from "../contracts/PlanStep";
import type { StepStatus } from "../contracts/StepStatus";
import type { ThreadItem } from "../contracts/ThreadItem";
import type { ThreadView } from "../contracts/ThreadView";
import type { WorkerRow } from "../contracts/WorkerRow";

/** A dot's meaning: grey not started, teal pulsing working, green done, amber waits for the user, red stuck. */
export type Dot = "waiting" | "working" | "done" | "needsYou" | "stuck" | "stopped" | "queued" | "blocked" | "previous";

export function hasOpenQuestion(items: ThreadItem[]): boolean {
  return items.some((item) => {
    if (item.type === "card") return item.answer === null;
    if (item.type === "turn") return hasOpenQuestion(item.items);
    if (item.type === "activity") return hasOpenQuestion(item.steps);
    return false;
  });
}

export function dotOf(worker: WorkerRow): Dot {
  if (worker.previousAttempt) return "previous";
  switch (worker.state) {
    case "queued":
    case "stopped":
      return worker.state;
    case "done":
      return "done";
    case "failed":
      return "stuck";
    case "running":
      return hasOpenQuestion(worker.items) ? "needsYou" : "working";
  }
}

/** A group's dot: the most urgent of its steps; done only when every step is. */
export function rollUp(dots: Dot[]): Dot {
  if (dots.every((dot) => dot === "done")) return "done";
  for (const dot of ["needsYou", "stuck", "working", "queued", "stopped"] as const) if (dots.includes(dot)) return dot;
  return "waiting";
}

interface WorkRow {
  name: string | null;
  workers: WorkerRow[];
}

/** Groups keep the order of their first worker; a worker without a group is its own row. */
function workRows(workers: WorkerRow[]): WorkRow[] {
  const rows: WorkRow[] = [];
  for (const worker of workers) {
    const known = worker.group === null ? undefined : rows.find((row) => row.name === worker.group);
    if (known) known.workers.push(worker);
    else rows.push({ name: worker.group, workers: [worker] });
  }
  return rows;
}

/** A playbook the task list names, shown as its label rather than as a step. */
function playbookOf(step: PlanStep): string | null {
  const match = /^(?:skills\/work\/)?playbooks\/([\w-]+)\.md$/.exec(step.text.trim());
  return match ? match[1]!.replaceAll("-", " ") : null;
}

export const STEP_DOT: Record<StepStatus, Dot> = {
  pending: "waiting", inProgress: "working", completed: "done", queued: "queued",
  failed: "stuck", stopped: "stopped", blocked: "blocked",
};

export function taskDot(status: string): Dot {
  if (status === "in_progress") return "working";
  return Object.hasOwn(STEP_DOT, status) ? STEP_DOT[status as StepStatus] : "waiting";
}

export function visibleSteps(plan: PlanStep[]) {
  return plan.filter((step) => playbookOf(step) === null);
}

/** Count each linked task once, even when the lead owns it or it has no worker yet.
 * Without task IDs, preserve independent groups and workers as their own units. */
export function overview(view: ThreadView) {
  const previous = view.workers.filter((worker) => worker.previousAttempt);
  const rows = workRows(view.workers.filter((worker) => !worker.previousAttempt));
  const groups = rows.map((row) => {
    const current = view.graph?.find((node) => node.task.id === row.name && row.workers.some((worker) => worker.id === node.owner));
    const state = rollUp(row.workers.map(dotOf));
    return current && state !== "needsYou" ? taskDot(current.status) : state;
  });
  const subagents = view.subagents.filter((helper) => !isCommand(helper));
  const helpers = subagents.map((helper) => STEP_DOT[helper.status]);
  const tasks = view.graph?.map((node) => taskDot(node.status));
  const plan = visibleSteps(view.plan);
  const steps = plan.map((step) => STEP_DOT[step.status]);
  const dots = tasks ?? (groups.length ? groups : steps.length ? steps : helpers);
  // Use the same source for the count and the active label, even with an older plan.
  const active = dots.indexOf("working");
  const current = active < 0 ? null : view.graph ? view.graph[active]?.task.text
    : groups.length ? rows[active]?.workers.find(worker => dotOf(worker) === "working")?.title
    : steps.length ? plan[active]?.text : subagents[active]?.title;
  const noun = "step";
  const done = dots.filter((dot) => dot === "done").length;
  const progress = `${done} of ${dots.length} ${noun}${dots.length === 1 ? "" : "s"} done`;
  const failure = groups.includes("stuck") ? "worker" : helpers.includes("stuck") ? "helper"
    : dots.includes("stuck") ? noun : null;
  const needsYou = groups.includes("needsYou");
  const attention = needsYou ? ", waiting for you" : failure ? `, ${failure} failed` : "";
  return { rows, groups, previous, subagents, dots, current, progress, done, attention, failed: !needsYou && !!failure };
}
