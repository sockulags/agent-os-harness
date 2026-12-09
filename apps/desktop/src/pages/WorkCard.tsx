import { IconCheck, IconChevronRight } from "@tabler/icons-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

import type { ThreadItem } from "../contracts/ThreadItem";
import type { WorkerRow } from "../contracts/WorkerRow";

/** A dot's meaning: grey not started, teal pulsing working, green done, amber waits for Lucas, red stuck. */
export type Dot = "waiting" | "working" | "done" | "needsYou" | "stuck";

const DOT_CLASS: Record<Dot, string> = {
  waiting: "bg-muted-foreground/30",
  working: "bg-primary",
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

function asksLucas(items: ThreadItem[]): boolean {
  return items.some((item) => {
    if (item.type === "card") return item.answer === null;
    if (item.type === "turn") return asksLucas(item.items);
    if (item.type === "activity") return asksLucas(item.steps);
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
      return asksLucas(worker.items) ? "needsYou" : "working";
  }
}

/** A group's dot: the most urgent of its steps; done only when every step is. */
export function rollUp(dots: Dot[]): Dot {
  if (dots.every((dot) => dot === "done")) return "done";
  for (const dot of ["stuck", "needsYou", "working"] as const) if (dots.includes(dot)) return dot;
  return dots.every((dot) => dot === "waiting") ? "waiting" : "working";
}

function DotMark({ dot }: { dot: Dot }) {
  return (
    <span className="relative mt-1.5 flex size-2 shrink-0" role="img" aria-label={DOT_LABEL[dot]}>
      {dot === "working" && <span className={cn("absolute size-full animate-ping rounded-full opacity-60", DOT_CLASS[dot])} />}
      <span className={cn("relative size-2 rounded-full", DOT_CLASS[dot])} />
    </span>
  );
}

/** The first line of the report, which the beta asks workers to write in plain words. */
function summary(worker: WorkerRow): string {
  const first = worker.report?.split("\n").find((line) => line.trim() !== "")?.trim();
  if (first) return first;
  if (worker.state === "queued") return "Waits for a free place.";
  if (worker.state === "running") return "Working on it.";
  return "No report.";
}

interface StepProps {
  worker: WorkerRow;
  Item: (props: { item: ThreadItem }) => React.ReactNode;
  onStop(): void;
}

function Step({ worker, Item, onStop }: StepProps) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState(false);
  const dot = dotOf(worker);
  const label = `${worker.role} ${worker.id} on ${worker.provider}`;
  const live = worker.state === "queued" || worker.state === "running";
  return (
    <li className={cn("rounded-xl", open && "bg-muted/50")} data-state={worker.state}>
      <button
        type="button"
        className="flex w-full items-start gap-2.5 px-2.5 py-1.5 text-left"
        aria-expanded={open}
        aria-label={`${open ? "Hide" : "Show"} ${label}`}
        onClick={() => setOpen(!open)}
      >
        <DotMark dot={dot} />
        <span className={cn("min-w-0 flex-1 leading-5", dot === "waiting" && "text-muted-foreground")}>{worker.title ?? ROLE_STEP[worker.role]}</span>
        <span className="max-w-24 shrink-0 truncate leading-5 text-muted-foreground">{worker.model ?? worker.provider}</span>
      </button>
      {open && (
        <div className="flex flex-col gap-1.5 pr-2.5 pb-2 pl-[1.75rem]">
          <p className="leading-relaxed text-muted-foreground">{summary(worker)}</p>
          <div className="flex items-center gap-2">
            <button type="button" className="flex items-center gap-1 text-primary" aria-expanded={detail} onClick={() => setDetail(!detail)}>
              <IconChevronRight className={cn("size-3 transition-transform", detail && "rotate-90")} />
              {worker.files.length > 0 ? `Show the change · ${worker.files.length === 1 ? "1 file" : `${worker.files.length} files`}` : "Show what it did"}
            </button>
            {live && (
              <Button variant="ghost" size="xs" className="ml-auto h-5 px-1.5 text-muted-foreground" aria-label={`Stop ${label}`} onClick={onStop}>
                Stop
              </Button>
            )}
          </div>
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
                <Item key={index} item={item} />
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

function Group({ name, workers, Item, onStop }: { name: string; workers: WorkerRow[]; Item: StepProps["Item"]; onStop(worker: string): void }) {
  const dot = rollUp(workers.map(dotOf));
  const [open, setOpen] = useState(dot !== "done" && dot !== "waiting");
  return (
    <li className={cn("rounded-xl", open && "bg-muted/30")}>
      <button type="button" className="flex w-full items-start gap-2.5 px-2.5 py-1.5 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        {dot === "done" ? <IconCheck className="mt-1 size-3 shrink-0 text-emerald-500" role="img" aria-label="done" /> : <DotMark dot={dot} />}
        <span className={cn("min-w-0 flex-1 leading-5 font-medium", dot === "waiting" && "font-normal text-muted-foreground")}>{name}</span>
        <IconChevronRight className={cn("mt-1 size-3 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
      </button>
      {open && (
        <ul className="flex flex-col pb-1 pl-3">
          {workers.map((worker) => (
            <Step key={worker.id} worker={worker} Item={Item} onStop={() => onStop(worker.id)} />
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
  return `${done} of ${rows.length} ${grouped ? "parts" : "steps"} done`;
}

interface CardProps {
  workers: WorkerRow[];
  /** The main agent's task list, which belongs with the work rather than in the header. */
  plan: string[];
  Item: StepProps["Item"];
  onStop(worker: string): void;
}

/** Spec 59: the thread's workers in one quiet card beside the chat, grouped by issue or unit. */
export function WorkCard({ workers, plan, Item, onStop, className }: CardProps & { className?: string }) {
  const rows = workRows(workers);
  return (
    <section className={cn("w-72 shrink-0 self-start rounded-2xl bg-white/60 p-1.5 text-xs shadow-[inset_0_1px_0_rgb(255_255_255/1),0_0_0_1px_rgb(0_0_0/0.06),0_6px_20px_-10px_rgb(0_0_0/0.2)] backdrop-blur-xl dark:bg-white/[0.05] dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.08),0_0_0_1px_rgb(255_255_255/0.06)]", className)} aria-label="Workers">
      <p className="px-2.5 pt-1.5 pb-2 text-[0.7rem] text-muted-foreground">{rows.length > 0 ? progress(rows) : "Task list"}</p>
      {rows.length > 0 && (
        <ul className="flex flex-col gap-0.5">
          {rows.map((row) =>
            row.name === null ? (
              row.workers.map((worker) => <Step key={worker.id} worker={worker} Item={Item} onStop={() => onStop(worker.id)} />)
            ) : (
              <Group key={row.name} name={row.name} workers={row.workers} Item={Item} onStop={onStop} />
            ),
          )}
        </ul>
      )}
      {plan.length > 0 && <TaskList plan={plan} open={rows.length === 0} />}
    </section>
  );
}

function TaskList({ plan, open: startOpen }: { plan: string[]; open: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div aria-label="Task list" role="group" className={cn(startOpen || "mt-1 border-t pt-1")}>
      {!startOpen && (
        <button type="button" className="flex w-full items-center gap-2.5 px-2.5 py-1.5 text-left text-muted-foreground" aria-expanded={open} onClick={() => setOpen(!open)}>
          <IconChevronRight className={cn("size-3 shrink-0 transition-transform", open && "rotate-90")} />
          Task list · {plan.length} steps
        </button>
      )}
      {open && (
        <ol className="flex list-decimal flex-col gap-1 pr-2.5 pb-1.5 pl-[1.75rem] leading-5 text-muted-foreground marker:text-muted-foreground/60">
          {plan.map((entry, index) => (
            <li key={index}>{entry}</li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * In a narrow window the card folds into a chip in the thread's header: one dot per row, and the
 * card drops down over the chat, so the chat keeps its width.
 */
export function WorkChip({ workers, plan, Item, onStop, className }: CardProps & { className?: string }) {
  const rows = workRows(workers);
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="xs"
            className={cn("shrink-0 gap-1.5 rounded-full border px-2 text-muted-foreground animate-in fade-in zoom-in-95", className)}
            aria-label={rows.length > 0 ? `Workers, ${progress(rows)}` : `Task list, ${plan.length} steps`}
          />
        }
      >
        <span className="flex items-center gap-1" aria-hidden>
          {rows.map((row, index) => {
            const dot = rollUp(row.workers.map(dotOf));
            return <span key={index} className={cn("size-1.5 rounded-full", DOT_CLASS[dot], dot === "working" && "animate-pulse")} />;
          })}
        </span>
        <span>
          {rows.length > 0 ? `${rows.filter((row) => rollUp(row.workers.map(dotOf)) === "done").length}/${rows.length}` : `${plan.length} steps`}
        </span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto gap-0 rounded-2xl p-0">
        <WorkCard workers={workers} plan={plan} Item={Item} onStop={onStop} className="max-h-[70vh] overflow-y-auto bg-transparent shadow-none backdrop-blur-none dark:bg-transparent dark:shadow-none" />
      </PopoverContent>
    </Popover>
  );
}
