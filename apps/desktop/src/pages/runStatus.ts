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

/** A command the agent left running, such as a dev server. The provider reports its agents separately. */
const isCommand = (helper: { id: string }) => helper.id.startsWith("task:");

function background(view: ThreadView) {
  const helpers = view.subagents.filter((helper) => helper.status === "pending" || helper.status === "inProgress");
  const commands = helpers.filter(isCommand);
  const workers = view.workers.filter((worker) => worker.state === "queued" || worker.state === "running");
  return { commands, agents: workers.length + helpers.length - commands.length };
}

/** The workers that go on while the agent waits for an answer. */
export function running({ workers }: ThreadView): string | undefined {
  const active = workers.filter((worker) => worker.state === "running");
  if (active.length > 1) return `${active.length} workers are still running`;
  if (active[0]?.role === "reviewer") return "The review is still running";
  return active[0] && `“${active[0].title}” is still running`;
}

/** The same beside an open question, by its name: the user should not take it for the work that waits. */
export function goesOn(view: ThreadView): string | undefined {
  const active = view.workers.filter((worker) => worker.state === "running");
  return active.length === 1 && active[0]!.title ? `Still running: ${active[0]!.title}` : running(view);
}

/** What goes on between turns, in words: a lone command by its own name. */
export function backgroundWork(view: ThreadView): { label: string; now: string } | null {
  const { commands, agents } = background(view);
  const count = (many: number, one: string) => (many ? `${many} background ${one}${many === 1 ? "" : "s"}` : "");
  if (!agents && !commands.length) return null;
  if (!agents && commands.length === 1) return { label: "Running in the background", now: commands[0]!.title };
  return { label: agents ? "Working" : "Running", now: [count(agents, "agent"), count(commands.length, "command")].filter(Boolean).join(" · ") };
}

/** The lead can accept a new prompt while delegated work is still in progress. */
export function backgroundCount(view: ThreadView): number {
  const { commands, agents } = background(view);
  const count = commands.length + agents;
  return count;
}
