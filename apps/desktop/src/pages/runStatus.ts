import type { ThreadView } from "../contracts/ThreadView";

const WORK_KIND: Record<string, string> = {
  "it-is-slow": "Speed",
  "it-is-broken": "Bug fix",
  "something-new": "New feature",
  "the-work-is-large": "Large work",
  "cleaner-code": "Cleanup",
  "the-work-is-interrupted": "Picking up",
  "the-beta-changes": "Beta change",
};

const PHASE: Record<ThreadView["run"]["phase"], string> = {
  open: "planning",
  begun: "working",
  ended: "done",
};

export function status(run: ThreadView["run"]): string {
  const action = run.decisions?.at(-1)?.action;
  if (run.interrupted || action === "interrupt") return "Interrupted";
  if (action === "close") return "Closed by user";
  if (run.blocked) return "Blocked";
  if (run.verified) return "Verified at completion";
  const phase = run.paused ? "paused" : PHASE[run.phase];
  const kind = run.journey ? WORK_KIND[run.journey] : undefined;
  return kind ? `${kind} · ${phase}` : phase.charAt(0).toUpperCase() + phase.slice(1);
}

/** The lead can accept a new prompt while delegated work is still in progress. */
export function backgroundCount(view: ThreadView): number {
  let count = 0;
  for (const worker of view.workers) {
    if (worker.state === "queued" || worker.state === "running") count++;
  }
  for (const helper of view.subagents) {
    if (helper.status === "pending" || helper.status === "inProgress") count++;
  }
  return count;
}
