import { IconChevronRight } from "@tabler/icons-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn, providerName } from "@/lib/utils";
import type { GraphNode } from "../contracts/GraphNode";
import type { PlanStep } from "../contracts/PlanStep";
import type { WorkerRow } from "../contracts/WorkerRow";
import { dotOf, rollUp, STEP_DOT, taskDot, visibleSteps, type Dot } from "./work-status";
import { DOT_LABEL, DotMark, Step, type StepProps, type Steering } from "./WorkSteps";

/** With more finished rows than this, they fold into one line so the open ones come first. */
const DONE_SHOWN = 3;

function DoneToggle({ count, open, onToggle }: { count: number; open: boolean; onToggle(): void }) {
  return (
    <li>
      <button type="button" className="flex w-full items-center gap-2 px-2.5 py-1 text-left text-muted-foreground hover:text-foreground" aria-expanded={open} onClick={onToggle}>
        <IconChevronRight className={cn("size-3 shrink-0 transition-transform", open && "rotate-90")} />
        {open ? "Hide finished" : `${count} finished`}
      </button>
    </li>
  );
}

const TITLE: Partial<Record<Dot, string>> = {
  waiting: "text-muted-foreground",
  queued: "text-muted-foreground",
  done: "text-muted-foreground",
  working: "font-medium",
  needsYou: "font-medium",
  stuck: "font-medium",
  blocked: "font-medium",
};

/** One task: its text, the one thing worth knowing about it now, and its workers behind the row. */
function Task({ node, workers, Item, onStop, ...steering }: {
  node: GraphNode; workers: WorkerRow[]; Item: StepProps["Item"]; onStop(worker: string): void;
} & Steering) {
  const { task, status, owner, waiting, retry } = node;
  const { onRestart, asked } = steering;
  const state = rollUp(workers.map(dotOf));
  const dot = workers.length > 0 && state === "needsYou" ? state : taskDot(status);
  const [open, setOpen] = useState(dot === "stuck" || dot === "working" || dot === "needsYou");
  useEffect(() => {
    if (asked && workers.some((worker) => worker.id === asked.worker)) setOpen(true);
  }, [asked, workers]);
  const who = workers.at(-1);
  const note = dot === "needsYou" ? "Waits for you"
    : waiting.length > 0 ? `Waiting for ${waiting.join(", ")}`
    : dot === "done" || dot === "waiting" ? null
    // Open, the worker under it says who and how it went.
    : open && who ? null
    : [who ? providerName(who.provider) : "Main agent", DOT_LABEL[dot]].join(" · ");
  const row = (
    <>
      <DotMark dot={dot} />
      <span className="min-w-0 flex-1 wrap-anywhere">
        <span className={cn("block text-[0.8125rem] leading-5", TITLE[dot])}>{task.text}</span>
        {note && <span className={cn("block leading-4 text-muted-foreground", dot === "stuck" && "text-red-800 dark:text-red-300", dot === "needsYou" && "text-amber-800 dark:text-amber-300")}>{note}</span>}
      </span>
    </>
  );
  return (
    <li data-status={status} title={task.id} className={cn("rounded-xl", open && workers.length > 0 && "bg-muted/30")}>
      {workers.length > 0 ? (
        <button type="button" className="flex w-full items-start gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-foreground/5" aria-expanded={open} onClick={() => setOpen(!open)}>
          {row}
          <IconChevronRight className={cn("mt-1 size-3 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        </button>
      ) : <div className="flex items-start gap-2 px-2.5 py-1.5">{row}</div>}
      {retry && owner && onRestart && (
        <Button className="mb-1.5 ml-7.5" size="xs" variant="outline" aria-label={`Try ${task.id} again`} onClick={() => onRestart(owner, null)}>Try again</Button>
      )}
      {open && workers.length > 0 && (
        <ul className="flex flex-col pb-1 pl-3">
          {workers.map((worker) => <Step key={worker.id} worker={worker} named={task.text} Item={Item} onStop={() => onStop(worker.id)} {...steering} />)}
        </ul>
      )}
    </li>
  );
}

/** The workers that belong to a task: named by it, or its owner now. */
export function workersOf(node: GraphNode, workers: WorkerRow[]): WorkerRow[] {
  return workers.filter((worker) => !worker.previousAttempt && (worker.group === node.task.id || worker.id === node.owner));
}

/** Tasks with dependencies. A task and its workers are one row, so the same work is not listed twice. */
export function TaskGraph({ graph, workers, ...rest }: {
  graph: GraphNode[]; workers: WorkerRow[]; Item: StepProps["Item"]; onStop(worker: string): void;
} & Steering) {
  const [showDone, setShowDone] = useState(false);
  const done = graph.filter((node) => node.status === "completed");
  const fold = done.length > DONE_SHOWN;
  return (
    <section aria-label="Tasks">
      <ol className="flex flex-col gap-0.5">
        {fold && <DoneToggle count={done.length} open={showDone} onToggle={() => setShowDone(!showDone)} />}
        {graph.filter((node) => !fold || showDone || node.status !== "completed").map((node) => (
          <Task key={node.task.id} node={node} workers={workersOf(node, workers)} {...rest} />
        ))}
      </ol>
    </section>
  );
}

/** The main agent's own list: a dot per step. Beside workers it stays folded. */
export function TaskList({ plan, open: alone }: { plan: PlanStep[]; open: boolean }) {
  const [open, setOpen] = useState(alone);
  const [showDone, setShowDone] = useState(false);
  const steps = visibleSteps(plan);
  const done = steps.filter((step) => step.status === "completed").length;
  const fold = done > DONE_SHOWN && done < steps.length;
  return (
    <div aria-label="Plan" role="group" className={cn(alone || "mt-1 border-t pt-1")}>
      {!alone && (
        <button type="button" className="flex w-full items-center gap-2 px-2.5 py-1.5 pointer-coarse:min-h-10 text-left text-muted-foreground" aria-expanded={open} onClick={() => setOpen(!open)}>
          <IconChevronRight className={cn("size-3 shrink-0 transition-transform", open && "rotate-90")} />
          Plan
        </button>
      )}
      {(alone || open) && (
        <ol className="flex flex-col gap-0.5 pb-1">
          {fold && <DoneToggle count={done} open={showDone} onToggle={() => setShowDone(!showDone)} />}
          {steps.filter((step) => !fold || showDone || step.status !== "completed").map((step, index) => {
            const dot = STEP_DOT[step.status];
            return (
              <li key={index} className="flex items-start gap-2 px-2.5 py-1" data-status={step.status}>
                <DotMark dot={dot} />
                <span className={cn("line-clamp-2 min-w-0 flex-1 text-[0.8125rem] leading-5", TITLE[dot])} title={step.text}>{step.text}</span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
