import { IconCheck, IconChevronRight, IconRepeat, IconSend } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";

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
import { cn, providerName } from "@/lib/utils";
import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { SubagentRow } from "../contracts/SubagentRow";
import type { ThreadItem } from "../contracts/ThreadItem";
import type { WorkerRow } from "../contracts/WorkerRow";
import { EARLIER } from "../threadUpdates";
import { useWhole } from "./earlierHistory";
import { dotOf, STEP_DOT, type Dot } from "./work-status";

export const DOT_CLASS: Record<Dot, string> = {
  waiting: "bg-muted-foreground/30",
  stopped: "bg-muted-foreground/60",
  previous: "bg-muted-foreground/40",
  queued: "bg-muted-foreground/40",
  blocked: "ring-1 ring-inset ring-muted-foreground/70",
  working: "bg-teal-700 dark:bg-teal-300",
  done: "bg-emerald-500",
  needsYou: "bg-amber-500",
  stuck: "bg-red-500",
};

export const DOT_LABEL: Record<Dot, string> = {
  waiting: "not started",
  stopped: "stopped",
  previous: "previous attempt",
  queued: "queued",
  blocked: "blocked",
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

export function DotMark({ dot }: { dot: Dot }) {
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

/** Spec 71: what the user can do with one worker besides stopping it. */
export interface Steering {
  onMessage?(worker: string, text: string): void;
  onRestart?(worker: string, model: string | null): void;
  /** The providers and the models the user keeps for each, for Run again. */
  models?: MainAgentChoice[];
  /** A worker whose question the user wants to see: its row opens. A new object asks again. */
  asked?: { worker: string } | null;
}

export interface StepProps extends Steering {
  worker: WorkerRow;
  Item: (props: { item: ThreadItem }) => React.ReactNode;
  onStop(): void;
  /** The task that the row stands under. A worker with the same name says who does it instead. */
  named?: string;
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

/** Spec 71: a line to the worker; its turn stops and goes on with the user's words. */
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

/** One worker: what it is for and how it goes. The rest is behind the row. */
export function Step({ worker, named, Item, onStop, onMessage, onRestart, models, asked }: StepProps) {
  const row = useRef<HTMLLIElement>(null);
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState(false);
  const [writing, setWriting] = useState(false);
  const loading = useWhole(worker.items, open && detail, worker.id);
  useEffect(() => {
    if (asked?.worker !== worker.id) return;
    setOpen(true);
    setDetail(true);
  }, [asked, worker.id]);
  useEffect(() => {
    if (asked?.worker === worker.id && detail) row.current?.querySelector<HTMLElement>("[data-card]")?.scrollIntoView?.({ block: "center" });
  }, [asked, detail, loading, worker.id]);
  const dot = dotOf(worker);
  const label = `${worker.role} ${worker.id} on ${worker.provider}`;
  const live = worker.state === "queued" || worker.state === "running";
  const report = open && summary(worker);
  return (
    <li ref={row} className={cn(
      "rounded-xl wrap-anywhere",
      open && "bg-muted/60",
      dot === "working" && "bg-teal-600/[0.08] dark:bg-teal-300/[0.08]",
      dot === "needsYou" && "bg-amber-500/10",
      dot === "stuck" && "bg-red-500/10",
    )} data-state={worker.state}>
      <button
        type="button"
        className="flex w-full items-start gap-2 rounded-xl px-2.5 py-2 pointer-coarse:py-2.5 text-left transition-colors hover:bg-foreground/5"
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
            <span className={cn("flex-1 text-[0.8125rem] leading-5 font-medium", (dot === "waiting" || dot === "done" && !open) && "font-normal text-muted-foreground")}>{worker.title && worker.title !== named ? worker.title : ROLE_STEP[worker.role]}</span>
            <IconChevronRight className={cn("mt-1 size-3 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-90")} />
          </span>
          <span className={cn("flex flex-wrap items-baseline gap-x-1 leading-4 text-muted-foreground", dot === "done" && !open && "sr-only")}>
            <span className="first-letter:uppercase">{worker.role} · {providerName(worker.provider)}</span>
            <span className={cn(
              dot === "working" && "text-teal-800 dark:text-teal-300",
              dot === "needsYou" && "font-medium text-amber-800 dark:text-amber-300",
              dot === "stuck" && "font-medium text-red-800 dark:text-red-300",
            )}>{dot === "working" ? <span className="sr-only">running</span> : `· ${dot === "needsYou" ? "Waiting for you" : worker.state}`}</span>
          </span>
          {/* Spec 70: what a running worker is on now, in one quiet line. */}
          {worker.now && (
            <span className="mt-1 truncate font-mono leading-4 text-muted-foreground" aria-label="Doing now" title={worker.now}>
              {worker.now.replace(/^(Read|Edit|Write) \S*\/(\S+)$/, "$1 $2")}
            </span>
          )}
        </span>
      </button>
      {open && (
        <div className="flex min-w-0 flex-col gap-2 px-2.5 pb-2">
          {worker.routingReason && <p className="text-muted-foreground">{worker.routingReason}</p>}
          {report && <p className="leading-relaxed text-muted-foreground">{report}</p>}
          {worker.model && <p className="text-muted-foreground" title={worker.model}>{modelLabel(worker, models)}</p>}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <button type="button" className="flex min-h-7 pointer-coarse:min-h-10 items-center gap-1 text-teal-800 dark:text-teal-300" aria-expanded={detail} onClick={() => setDetail(!detail)}>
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
              {loading && <p role="status" className="text-muted-foreground">Loading older steps…</p>}
              {worker.items.map((item, index) => item !== EARLIER && (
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

export function Group({ name, dot, workers, Item, onStop, ...steering }: { name: string; dot: Dot; workers: WorkerRow[]; Item: StepProps["Item"]; onStop(worker: string): void } & Steering) {
  const [open, setOpen] = useState(dot === "stuck" || dot === "working" || dot === "needsYou");
  const asked = steering.asked;
  useEffect(() => {
    if (asked && workers.some((worker) => worker.id === asked.worker)) setOpen(true);
  }, [asked, workers]);
  return (
    <li className={cn("rounded-xl", open && "bg-muted/30")}>
      <button type="button" className="flex w-full items-start gap-2.5 px-2.5 py-1.5 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        <DotMark dot={dot} />
        <span className={cn("min-w-0 flex-1 text-[0.8125rem] leading-5 font-medium wrap-anywhere", dot === "waiting" && "font-normal text-muted-foreground")}>{name}</span>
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

/** Spec 72: the model's name as the pickers show it, or the provider's when none was set. */
function modelLabel(worker: WorkerRow, models?: MainAgentChoice[]): string {
  if (worker.model === null) return providerName(worker.provider);
  const offered = models?.find((choice) => choice.provider === worker.provider)?.models ?? [];
  return offered.find((model) => model.id === worker.model)?.name ?? worker.model;
}

/** Helpers the main agent started with its own tool: a dot and the title, like a worker. */
export function Subagent({ helper }: { helper: SubagentRow }) {
  const dot = STEP_DOT[helper.status];
  return (
    <li className="flex items-start gap-2 px-2.5 py-1.5" data-kind="subagent">
      <DotMark dot={dot} />
      <span className={cn("min-w-0 flex-1 text-[0.8125rem] leading-5 wrap-anywhere", dot === "done" && "text-muted-foreground")}>{helper.title}</span>
      <span className="shrink-0 leading-5 text-muted-foreground first-letter:uppercase">
        {[dot === "stuck" ? helper.status : dot !== "done" && DOT_LABEL[dot]].filter(Boolean).join(" · ")}
      </span>
    </li>
  );
}
