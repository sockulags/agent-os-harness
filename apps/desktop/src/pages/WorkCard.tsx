import { IconAlertCircle, IconCheck, IconChevronRight, IconLayoutSidebarRight, IconRepeat, IconSend } from "@tabler/icons-react";
import { memo, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PANEL } from "@/lib/glass";
import { cn, providerName } from "@/lib/utils";

import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { PlanStep } from "../contracts/PlanStep";
import type { StepStatus } from "../contracts/StepStatus";
import type { SubagentRow } from "../contracts/SubagentRow";
import type { ThreadItem } from "../contracts/ThreadItem";
import type { ThreadView } from "../contracts/ThreadView";
import { ReviewLinks, type ReviewControls } from "./ThreadReview";
import type { WorkerRow } from "../contracts/WorkerRow";

/** A dot's meaning: grey not started, teal pulsing working, green done, amber waits for Lucas, red stuck. */
export type Dot = "waiting" | "working" | "done" | "needsYou" | "stuck";

const DOT_CLASS: Record<Dot, string> = {
  waiting: "bg-muted-foreground/30",
  working: "bg-teal-700 dark:bg-teal-300",
  done: "bg-emerald-500",
  needsYou: "bg-amber-500",
  stuck: "bg-red-500",
};

const DOT_LABEL: Record<Dot, string> = {
  waiting: "not started",
  working: "working",
  done: "done",
  needsYou: "waits for you",
  stuck: "stuck",
};

const ROLE_STEP: Record<WorkerRow["role"], string> = {
  reader: "Read",
  builder: "Build",
  verifier: "Verify",
  reviewer: "Review",
  judge: "Judge",
};

export function hasOpenQuestion(items: ThreadItem[]): boolean {
  return items.some((item) => {
    if (item.type === "card") return item.answer === null;
    if (item.type === "turn") return hasOpenQuestion(item.items);
    if (item.type === "activity") return hasOpenQuestion(item.steps);
    return false;
  });
}

export function dotOf(worker: WorkerRow): Dot {
  switch (worker.state) {
    case "queued":
    case "stopped":
      return "waiting";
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
  for (const dot of ["stuck", "needsYou", "working"] as const) if (dots.includes(dot)) return dot;
  return dots.every((dot) => dot === "waiting") ? "waiting" : "working";
}

function DotMark({ dot }: { dot: Dot }) {
  if (dot === "done") return <IconCheck className="mt-1 size-3 shrink-0 text-emerald-700 dark:text-emerald-300" role="img" aria-label="done" />;
  return (
    <span className="relative mt-1 flex size-3 shrink-0 items-center justify-center" role="img" aria-label={DOT_LABEL[dot]}>
      {dot === "working" && <span className={cn("absolute size-3 rounded-full opacity-25 motion-safe:animate-pulse", DOT_CLASS[dot])} />}
      <span className={cn("relative size-2 rounded-full", DOT_CLASS[dot])} />
    </span>
  );
}

/** The first line of the report, which the beta asks workers to write in plain words. */
function summary(worker: WorkerRow): string | null {
  const first = worker.report?.split("\n").find((line) => line.trim() !== "")?.trim();
  if (first) return first;
  if (worker.state === "queued") return "Waits for a free place.";
  if (worker.state === "running") return null;
  return "No report.";
}

/** Spec 71: what Lucas can do with one worker besides stopping it. */
interface Steering {
  onMessage?(worker: string, text: string): void;
  onRestart?(worker: string, model: string | null): void;
  /** The providers and the models Lucas keeps for each, for Run again. */
  models?: MainAgentChoice[];
}

interface StepProps extends Steering {
  worker: WorkerRow;
  Item: (props: { item: ThreadItem }) => React.ReactNode;
  onStop(): void;
}

/** Spec 71: Run again, on the same model or another the provider offers. */
function RunAgain({ worker, onRestart }: { worker: WorkerRow; onRestart(worker: string, model: string | null): void }) {
  const provider = worker.restartProvider ?? worker.provider;
  const switched = provider !== worker.provider;
  const offered = worker.restartModels.filter(model => switched || model.id !== worker.model);
  if (!worker.canRestart && offered.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="xs" className="h-7 px-1.5 text-muted-foreground" aria-label={`Run ${worker.id} again`} />}>
        <IconRepeat data-icon="inline-start" />
        Run again
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-48">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Run this task again{worker.state === "running" ? "; this one stops" : ""}</DropdownMenuLabel>
          {worker.canRestart && (
            <DropdownMenuItem onClick={() => onRestart(worker.id, null)}>
              {switched ? `Run on ${providerName(provider)}` : "Same model"}
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
        {offered.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>On another model</DropdownMenuLabel>
              {offered.map((model) => (
                <DropdownMenuItem key={model.id} onClick={() => onRestart(worker.id, model.id)}>
                  {model.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Spec 71: a line to the worker; its turn stops and goes on with Lucas's words. */
function WorkerMessage({ worker, onMessage, onDone }: { worker: WorkerRow; onMessage(worker: string, text: string): void; onDone(): void }) {
  const [text, setText] = useState("");
  return (
    <form
      className="flex items-center gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!text.trim()) return;
        onMessage(worker.id, text.trim());
        setText("");
        onDone();
      }}
    >
      <Input autoFocus aria-label={`Message to ${worker.id}`} className="h-7 text-xs" value={text} placeholder="Tell this worker…" onChange={(event) => setText(event.target.value)} />
      <Button type="submit" size="icon-xs" aria-label="Send to the worker" disabled={!text.trim()}>
        <IconSend />
      </Button>
    </form>
  );
}

function Step({ worker, Item, onStop, onMessage, onRestart, models }: StepProps) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState(false);
  const [writing, setWriting] = useState(false);
  const dot = dotOf(worker);
  const label = `${worker.role} ${worker.id} on ${worker.provider}`;
  const live = worker.state === "queued" || worker.state === "running";
  const report = open && summary(worker);
  return (
    <li className={cn(
      "rounded-xl wrap-anywhere",
      open && "bg-muted/60",
      dot === "working" && "bg-teal-600/[0.08] dark:bg-teal-300/[0.08]",
      dot === "needsYou" && "bg-amber-500/10",
      dot === "stuck" && "bg-red-500/10",
    )} data-state={worker.state}>
      <button
        type="button"
        className="flex w-full items-start gap-2 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-foreground/5"
        aria-expanded={open}
        aria-label={`${open ? "Hide" : "Show"} ${label}`}
        onClick={() => {
          if (!open && dot === "needsYou") setDetail(true);
          setOpen(!open);
        }}
      >
        <DotMark dot={dot} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-start gap-1">
            <span className={cn("flex-1 text-[13px] leading-5 font-medium", (dot === "waiting" || dot === "done" && !open) && "font-normal text-muted-foreground")}>{worker.title ?? ROLE_STEP[worker.role]}</span>
            <IconChevronRight className={cn("mt-1 size-3 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-90")} />
          </span>
          <span className={cn("flex flex-wrap items-baseline gap-x-1 leading-4 text-muted-foreground", dot === "done" && !open && "sr-only")}>
            <span className="first-letter:uppercase">{worker.role} · {providerName(worker.provider)}</span>
            <span className={cn(
              dot === "working" && "text-teal-800 dark:text-teal-300",
              dot === "needsYou" && "font-medium text-amber-800 dark:text-amber-300",
              dot === "stuck" && "font-medium text-red-800 dark:text-red-300",
            )}>· {dot === "needsYou" ? "Waiting for you" : worker.state}</span>
            {worker.model && <span className="ml-auto max-w-full truncate" title={worker.model}>{modelLabel(worker, models)}</span>}
          </span>
          {/* Spec 70: what a running worker is on now, in one quiet line. */}
          {worker.now && (
            <span className="mt-1 truncate font-mono leading-4 text-muted-foreground" aria-label="Doing now" title={worker.now}>
              {worker.now}
            </span>
          )}
        </span>
      </button>
      {open && (
        <div className="flex min-w-0 flex-col gap-2 px-2.5 pb-2">
          {worker.routingReason && <p className="text-muted-foreground">{worker.routingReason}</p>}
          {report && <p className="leading-relaxed text-muted-foreground">{report}</p>}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <button type="button" className="flex min-h-7 items-center gap-1 text-teal-800 dark:text-teal-300" aria-expanded={detail} onClick={() => setDetail(!detail)}>
              <IconChevronRight className={cn("size-3 transition-transform", detail && "rotate-90")} />
              {detail ? "Hide details" : worker.files.length > 0 ? `Show the change · ${worker.files.length === 1 ? "1 file" : `${worker.files.length} files`}` : "Show what it did"}
            </button>
            <span className="-mr-1.5 ml-auto flex flex-wrap items-center">
              {worker.state === "running" && onMessage && (
                <Button variant="ghost" size="xs" className="h-7 px-1.5 text-muted-foreground" aria-label={`Message ${label}`} aria-expanded={writing} onClick={() => setWriting(!writing)}>
                  Message
                </Button>
              )}
              {onRestart && <RunAgain worker={worker} onRestart={onRestart} />}
              {live && (
                <Button variant="ghost" size="xs" className="h-7 px-1.5 text-muted-foreground" aria-label={`Stop ${label}`} onClick={onStop}>
                  Stop
                </Button>
              )}
            </span>
          </div>
          {writing && onMessage && <WorkerMessage worker={worker} onMessage={onMessage} onDone={() => setWriting(false)} />}
          {detail && (
            <div className="flex flex-col gap-1.5 border-l pl-2.5" role="region" aria-label={`Transcript of ${label}`}>
              {worker.files.length > 0 && (
                <ul className="flex flex-col gap-0.5" aria-label="Files changed">
                  {worker.files.map((file) => (
                    <li key={file}>
                      <code>{file}</code>
                    </li>
                  ))}
                </ul>
              )}
              {worker.items.map((item, index) => (
                <Item key={item.type === "card" ? `card:${item.id}` : index} item={item} />
              ))}
              <span className="text-muted-foreground">
                {`${worker.provider} · ${worker.inputTokens.toLocaleString("en")} in / ${worker.outputTokens.toLocaleString("en")} out`}
              </span>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function Group({ name, workers, Item, onStop, ...steering }: { name: string; workers: WorkerRow[]; Item: StepProps["Item"]; onStop(worker: string): void } & Steering) {
  const dot = rollUp(workers.map(dotOf));
  const [open, setOpen] = useState(dot !== "done" && dot !== "waiting");
  return (
    <li className={cn("rounded-xl", open && "bg-muted/30")}>
      <button type="button" className="flex w-full items-start gap-2.5 px-2.5 py-1.5 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        <DotMark dot={dot} />
        <span className={cn("min-w-0 flex-1 text-[13px] leading-5 font-medium wrap-anywhere", dot === "waiting" && "font-normal text-muted-foreground")}>{name}</span>
        <IconChevronRight className={cn("mt-1 size-3 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
      </button>
      {open && (
        <ul className="flex flex-col pb-1 pl-3">
          {workers.map((worker) => (
            <Step key={worker.id} worker={worker} Item={Item} onStop={() => onStop(worker.id)} {...steering} />
          ))}
        </ul>
      )}
    </li>
  );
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

function progress(rows: WorkRow[]): string {
  const done = rows.filter((row) => rollUp(row.workers.map(dotOf)) === "done").length;
  const grouped = rows.some((row) => row.name !== null);
  const noun = grouped ? "part" : "worker";
  return `${done} of ${rows.length} ${noun}${rows.length === 1 ? "" : "s"} done`;
}

const STEP_DOT: Record<StepStatus, Dot> = { pending: "waiting", inProgress: "working", completed: "done" };

/** A playbook the task list names, shown as its label rather than as a step. */
function playbookOf(step: PlanStep): string | null {
  const match = /^(?:skills\/work\/)?playbooks\/([\w-]+)\.md$/.exec(step.text.trim());
  return match ? match[1]!.replaceAll("-", " ") : null;
}

/** Spec 72: the model's name as the pickers show it, or the provider's when none was set. */
function modelLabel(worker: WorkerRow, models?: MainAgentChoice[]): string {
  if (worker.model === null) return providerName(worker.provider);
  const offered = models?.find((choice) => choice.provider === worker.provider)?.models ?? [];
  return offered.find((model) => model.id === worker.model)?.name ?? worker.model;
}

/** Helpers the main agent started with its own tool: a dot and the title, like a worker. */
function Subagent({ helper }: { helper: SubagentRow }) {
  const dot = STEP_DOT[helper.status];
  return (
    <li className="flex items-start gap-2.5 px-2.5 py-1.5" data-kind="subagent">
      <DotMark dot={dot} />
      <span className="min-w-0 flex-1 leading-5 wrap-anywhere">{helper.title}</span>
      <span className="shrink-0 leading-5 text-muted-foreground">Helper{dot !== "done" && ` · ${DOT_LABEL[dot]}`}</span>
    </li>
  );
}

interface CardProps extends Steering {
  view: ThreadView;
  review: ReviewControls | null;
  Item: StepProps["Item"];
  onStop(worker: string): void;
}

/** Spec 59: the thread's workers in one quiet card beside the chat, grouped by issue or unit. */
export const WorkCard = memo(function WorkCard({ view, review, Item, onStop, className, ...steering }: CardProps & { className?: string }) {
  const { workers, plan, subagents, run, meta } = view;
  const rows = workRows(workers);
  const working = rows.length > 0 || subagents.length > 0;
  const stage = run.stage && run.stage !== "none" ? run.stage.replaceAll("-", " ") : null;
  return (
    <section className={cn("w-72 shrink-0 self-start rounded-2xl p-1.5 text-xs", PANEL, className)} aria-label={working || plan.length ? "Workers" : "Work overview"}>
      <div className="mx-2.5 mb-1 flex flex-col gap-1.5 border-b pt-2 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
          <span className="text-sm font-semibold wrap-anywhere text-foreground first-letter:uppercase">{stage ?? "Thread"}{run.paused ? " · paused" : run.phase === "ended" ? " · ended" : ""}</span>
          <span className="shrink-0">{providerName(meta.provider)} · Lead</span>
        </div>
        {run.acceptance && (
          <p title={run.acceptance} className="line-clamp-3 leading-relaxed font-medium wrap-anywhere">
            Done when {run.acceptance}
          </p>
        )}
        {run.decisions?.map((decision, index) => (
          <div key={index} className="text-sm wrap-anywhere">
            {decision.previousCheck && <div>Previous check · {decision.previousCheck}</div>}
            <div>{decision.instruction}</div>
            {decision.action === "close" && <div>Closed by user without verification</div>}
            {decision.action === "interrupt" && <div>Interrupted</div>}
          </div>
        ))}
        {run.qualityIssue && !run.blocked && (
          <details className="rounded-lg bg-amber-500/10 px-2 py-1.5 leading-relaxed wrap-anywhere text-amber-800 dark:text-amber-300">
            <summary className="cursor-pointer">Verification needs attention</summary>
            <p className="pt-1">{run.qualityIssue}</p>
          </details>
        )}
      </div>
      {rows.length > 0 && (
        <p className="px-2.5 py-1.5 text-xs font-medium text-muted-foreground">{progress(rows)}</p>
      )}
      {rows.length > 0 && (
        <ul className="flex flex-col gap-0.5">
          {rows.map((row) =>
            row.name === null ? (
              row.workers.map((worker) => <Step key={worker.id} worker={worker} Item={Item} onStop={() => onStop(worker.id)} {...steering} />)
            ) : (
              <Group key={row.name} name={row.name} workers={row.workers} Item={Item} onStop={onStop} {...steering} />
            ),
          )}
        </ul>
      )}
      {subagents.length > 0 && (
        <ul aria-label="Helpers" className="mt-1 flex flex-col gap-0.5 border-t pt-1">
          {subagents.map((helper) => (
            <Subagent key={helper.id} helper={helper} />
          ))}
        </ul>
      )}
      {view.graph ? <ExecutionGraph graph={view.graph} onRestart={steering.onRestart} /> : plan.length > 0 && <TaskList plan={plan} open={!working} />}
      {review?.visible && <ReviewLinks review={review} />}
    </section>
  );
});

/** The main agent's plan as quiet rows: a dot per step, the playbook as a label above them. */
function ExecutionGraph({ graph, onRestart }: { graph: NonNullable<ThreadView["graph"]>; onRestart?: Steering["onRestart"] }) {
  return (
    <section aria-label="Execution graph" className="mt-2 border-t px-2.5 py-3">
      <h3 className="font-medium">Execution graph</h3>
      <ol className="space-y-2 pt-2">
        {graph.map(({ task, status, owner, waiting, retry }) => (
          <li key={task.id} className="min-w-0 wrap-anywhere">
            {task.dependsOn.length > 0 && (
              <div className="mb-1 border-l border-current/20 pl-2 text-muted-foreground">
                {waiting.length ? "Waiting for " + waiting.join(", ") : "After " + task.dependsOn.join(", ")} ↓
              </div>
            )}
            <div className={cn(
              "rounded-lg border p-2",
              status === "failed" && "border-red-500/40 bg-red-500/10",
              status === "blocked" && "border-amber-500/40 bg-amber-500/10",
            )}>
              <div className="flex flex-wrap items-baseline justify-between gap-1">
                <strong className="font-mono">{task.id}</strong>
                <span className={cn(
                  "text-muted-foreground",
                  status === "failed" && "font-medium text-red-800 dark:text-red-300",
                  status === "blocked" && "font-medium text-amber-800 dark:text-amber-300",
                )}>{owner ?? "Lead"} · {status.replaceAll("_", " ")}</span>
              </div>
              <p className="mt-1">{task.text}</p>
              {retry && owner && onRestart && (
                <Button className="mt-2" size="xs" variant="outline" onClick={() => onRestart(owner, null)}>Retry {task.id}</Button>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function TaskList({ plan, open: startOpen }: { plan: PlanStep[]; open: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const steps = plan.filter((step) => playbookOf(step) === null);
  const done = steps.filter((step) => step.status === "completed").length;
  // Spec 72: the playbook's name is Agent OS's word; the steps say what it is.
  const heading = `${done} of ${steps.length} steps done`;
  return (
    <div aria-label="Task list" role="group" className={cn(startOpen || "mt-1 border-t pt-1")}>
      {startOpen ? (
        <p className="px-2.5 pt-1.5 pb-2 text-muted-foreground first-letter:uppercase">{heading}</p>
      ) : (
        <button type="button" className="flex w-full items-center gap-2.5 px-2.5 py-1.5 text-left text-muted-foreground" aria-expanded={open} onClick={() => setOpen(!open)}>
          <IconChevronRight className={cn("size-3 shrink-0 transition-transform", open && "rotate-90")} />
          <span className="first-letter:uppercase">Task list · {heading}</span>
        </button>
      )}
      {open && (
        <ol className="flex flex-col gap-0.5 pb-1">
          {steps.map((step, index) => {
            const dot = STEP_DOT[step.status];
            return (
              <li key={index} className="flex items-start gap-2.5 px-2.5 py-1" data-status={step.status}>
                <DotMark dot={dot} />
                <span className={cn("line-clamp-2 min-w-0 flex-1 leading-5", dot === "waiting" && "text-muted-foreground", dot === "done" && "text-muted-foreground line-through decoration-muted-foreground/40")} title={step.text}>
                  {step.text}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/**
 * In a narrow window the card folds into a chip in the thread's header: one dot per row, and the
 * card drops down over the chat, so the chat keeps its width.
 */
export const WorkChip = memo(function WorkChip({ view, className, onOpen, ...props }: CardProps & { className?: string; onOpen?(): void }) {
  const { workers, plan } = view;
  const rows = workRows(workers);
  const dots = rows.map((row) => rollUp(row.workers.map(dotOf)));
  const attention = dots.includes("stuck") ? ", worker failed" : dots.includes("needsYou") ? ", waiting for you" : "";
  return (
    <Popover onOpenChange={(open) => { props.review?.setPopover(open); if (open) onOpen?.(); }}>
      <PopoverTrigger
        render={
          <Button
            ref={props.review?.chip}
            variant="ghost"
            size="xs"
            className={cn("shrink-0 gap-1.5 rounded-full border px-2 text-muted-foreground motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95", className)}
            aria-label={rows.length > 0 ? `Work overview, ${progress(rows)}${attention}` : plan.length ? `Task list, ${plan.length} steps` : "Work overview"}
          />
        }
      >
        <span className="flex items-center gap-1" aria-hidden>
          {attention ? (
            <IconAlertCircle className={dots.includes("stuck") ? "text-red-700 dark:text-red-300" : "text-amber-800 dark:text-amber-300"} />
          ) : dots.slice(0, 4).map((dot, index) => (
            <span key={index} className={cn("size-1.5 rounded-full", DOT_CLASS[dot], dot === "working" && "motion-safe:animate-pulse")} />
          ))}
        </span>
        <span>
          {rows.length > 0 ? `${dots.filter((dot) => dot === "done").length}/${rows.length}` : plan.length ? `${plan.length} steps` : <IconLayoutSidebarRight />}
        </span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto gap-0 rounded-2xl p-0">
        <WorkCard view={view} {...props} className="max-h-[70vh] overflow-y-auto bg-transparent shadow-none backdrop-blur-none dark:bg-transparent dark:shadow-none" />
      </PopoverContent>
    </Popover>
  );
});
