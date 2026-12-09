import { useEffect, useRef, useState } from "react";

import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { ThreadChoice } from "../contracts/ThreadChoice";
import type { ThreadItem } from "../contracts/ThreadItem";
import type { Trust } from "../contracts/Trust";
import type { ThreadView } from "../contracts/ThreadView";
import type { WorkerRow } from "../contracts/WorkerRow";
import { IconArrowUp, IconChevronDown, IconChevronRight, IconPlayerStopFilled } from "@tabler/icons-react";

import { Markdown } from "@/components/markdown";
import { ErrorText } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

interface Props {
  view: ThreadView;
  onSend(message: string): void;
  onStop(): void;
  onAnswer(card: string, answer: string): void;
  onStopWorker(worker: string): void;
  onUndoSetting(change: number): void;
  error: string | null;
  /** What the thread's provider offers, from the probe; none when the probe has not seen it. */
  choice: MainAgentChoice | null;
  /** Spec 58: a new model, thought level or trust level, from the next turn on. */
  onChoice(choice: ThreadChoice): void;
}

const PHASE: Record<ThreadView["run"]["phase"], string> = {
  open: "not begun",
  begun: "begun",
  ended: "ended",
};

function short(text: string, length = 140): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > length ? `${line.slice(0, length - 1)}…` : line;
}

/** `{"path":"a.md"}` reads as `a.md`: the values, without the JSON around them. */
function argumentsLine(text: string): string {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return short(
        Object.values(parsed as Record<string, unknown>)
          .map((value) => (typeof value === "string" ? value : JSON.stringify(value)))
          .join(" · "),
        80,
      );
    }
  } catch {
    // Not JSON: shown as it is.
  }
  return short(text, 80);
}

const PHASE_CLASS: Record<ThreadView["run"]["phase"], string> = {
  open: "bg-muted font-normal text-muted-foreground",
  begun: "bg-emerald-500/10 font-normal text-emerald-700 dark:text-emerald-300",
  ended: "bg-muted font-normal text-muted-foreground",
};

/** 18200 reads as 18.2k. */
function compact(count: number): string {
  return count < 1000 ? String(count) : `${(count / 1000).toFixed(1).replace(/\.0$/, "")}k`;
}

/** The last part of a Windows or POSIX path. */
function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

const TRUST_LABEL: Record<ThreadView["meta"]["trust"], string> = { ask: "Ask me", standard: "Standard", full: "Full" };

const TRUST_ORDER: Trust[] = ["ask", "standard", "full"];

const chip = "font-normal data-popup-open:bg-muted";

/** The composer's two chips: the agent's model and thinking, and the trust level. Each opens a menu. */
function ChoiceMenus({ meta, choice, onChoice }: { meta: ThreadView["meta"]; choice: MainAgentChoice | null; onChoice(choice: ThreadChoice): void }) {
  const current: ThreadChoice = { model: meta.model, thoughtLevel: meta.thoughtLevel, trust: meta.trust };
  const models = choice?.models ?? [];
  const levels = choice?.thoughtLevels ?? [];
  const modelName = models.find((option) => option.id === meta.model)?.name ?? meta.model ?? "default";
  const levelName = levels.find((option) => option.id === meta.thoughtLevel)?.name ?? meta.thoughtLevel;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="secondary" size="xs" className={chip} aria-label="Model and thinking" />}>
          {meta.provider} · {modelName}
          {levelName ? ` · ${levelName}` : ""}
          <IconChevronDown data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" className="w-auto min-w-56">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Model, from the next reply</DropdownMenuLabel>
            {models.length === 0 && <DropdownMenuLabel className="font-normal">The probe saw no model choice.</DropdownMenuLabel>}
            <DropdownMenuRadioGroup value={meta.model ?? ""} onValueChange={(value: string) => onChoice({ ...current, model: value })}>
              {models.map((option) => (
                <DropdownMenuRadioItem key={option.id} value={option.id}>
                  {option.name}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
          {levels.length > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuLabel>Thinking</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={meta.thoughtLevel ?? ""} onValueChange={(value: string) => onChoice({ ...current, thoughtLevel: value })}>
                  {levels.map((option) => (
                    <DropdownMenuRadioItem key={option.id} value={option.id}>
                      {option.name}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="xs" className={cn(chip, "text-muted-foreground")} aria-label="Trust" title={TRUST[meta.trust]} />}
        >
          {TRUST_LABEL[meta.trust]}
          <IconChevronDown data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" className="w-auto min-w-72">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Trust, from the next reply</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={meta.trust} onValueChange={(value: Trust) => onChoice({ ...current, trust: value })}>
              {TRUST_ORDER.map((level) => (
                <DropdownMenuRadioItem key={level} value={level} className="items-start">
                  <span className="flex flex-col">
                    <span>{TRUST_LABEL[level]}</span>
                    <span className="text-xs text-muted-foreground">{TRUST[level]}</span>
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

const TRUST: Record<ThreadView["meta"]["trust"], string> = {
  ask: "asks before every change",
  standard: "asks before risky commands",
  full: "asks nothing",
};

/** `"a"` reads as a, and a missing value as unset. */
function settingValue(json: string | null): string {
  if (json === null) return "unset";
  return short(json.startsWith('"') ? (JSON.parse(json) as string) : json, 60);
}

interface ItemProps {
  item: ThreadItem;
  onAnswer: Props["onAnswer"];
  onUndo?: Props["onUndoSetting"];
}

// A fold reads as one quiet line with a chevron that turns when it opens.
const foldSummary =
  "flex w-fit max-w-full cursor-pointer list-none items-center gap-1 rounded-lg px-1.5 py-0.5 text-xs text-muted-foreground transition-colors select-none hover:bg-muted hover:text-foreground [&::-webkit-details-marker]:hidden";
const foldBody = "mt-1 mb-2 ml-3 flex flex-col gap-1.5 border-l pl-3";

function Chevron() {
  return <IconChevronRight className="size-3 shrink-0 transition-transform [[open]>summary>&]:rotate-90" aria-hidden />;
}

const kindClass = "shrink-0 font-mono text-[0.7rem] tracking-wide text-muted-foreground/70 uppercase";

function Item({ item, onAnswer, onUndo }: ItemProps) {
  switch (item.type) {
    case "user":
      return <div className="max-w-[80%] self-end rounded-3xl rounded-br-md bg-primary px-4 py-2.5 text-sm whitespace-pre-wrap text-primary-foreground">{item.text}</div>;
    case "agent":
      return (
        <div className="max-w-3xl text-sm" data-kind="agent">
          <Markdown text={item.text} />
        </div>
      );
    case "thought":
      return <div className="text-xs text-muted-foreground italic">{item.text}</div>;
    case "tool":
      return (
        <div className="flex items-baseline gap-2 text-xs text-muted-foreground" data-kind="tool">
          <span className={kindClass}>{item.kind || "tool"}</span>
          <span className="min-w-0 flex-1 truncate font-mono">{short(item.title)}</span>
          <span className="shrink-0 text-muted-foreground/70">{item.status}</span>
        </div>
      );
    case "harnessTool":
      return (
        <details className="group text-xs" data-kind="harness">
          <summary className={cn(foldSummary, "px-0 hover:bg-transparent")}>
            <Chevron />
            <span className={kindClass}>harness</span>
            <span className="truncate font-mono">
              {item.tool} {argumentsLine(item.arguments)}
            </span>
          </summary>
          <pre className="mt-1 ml-4 max-h-64 overflow-auto rounded-xl bg-muted/60 p-3 font-mono text-xs whitespace-pre-wrap">{item.result}</pre>
        </details>
      );
    case "activity":
      return (
        <details className="group" data-kind="activity">
          <summary className={foldSummary}>
            <Chevron />
            <span className="truncate">{item.summary}</span>
          </summary>
          <div className={foldBody}>
            {item.steps.map((step, index) => (
              <Item key={index} item={step} onAnswer={onAnswer} onUndo={onUndo} />
            ))}
          </div>
        </details>
      );
    case "turn":
      return (
        <details className="group" data-kind="turn">
          <summary className={foldSummary}>
            <Chevron />
            <span className="truncate">{item.summary}</span>
          </summary>
          <div className={cn(foldBody, "gap-2 [&_[data-kind=agent]]:text-xs [&_[role=note]]:rounded-xl [&_[role=note]]:px-3 [&_[role=note]]:py-1.5 [&_[role=note]]:text-xs")}>
            {item.items.map((inner, index) => (
              <Item key={index} item={inner} onAnswer={onAnswer} onUndo={onUndo} />
            ))}
          </div>
        </details>
      );
    case "gate":
      if (item.decision === "allowed") return null;
      return (
        <div
          className={cn(
            "rounded-2xl border px-4 py-3 text-sm",
            item.decision === "refused"
              ? "border-destructive/30 bg-destructive/5 text-destructive"
              : "border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-400",
          )}
          role="note"
          aria-label={`Gate ${item.decision}`}
        >
          <strong className="font-medium">{item.decision === "refused" ? "Gate refused" : "Gate asked"}</strong> {item.subject}
          <p className="mt-1 text-xs opacity-80">{item.reason}</p>
        </div>
      );
    case "stage":
      return (
        <div className="self-center text-[0.7rem] tracking-wide text-muted-foreground uppercase">
          Stage begun: {item.journey} · {item.stage}
        </div>
      );
    case "runEnded":
      return <div className="self-center text-[0.7rem] tracking-wide text-muted-foreground uppercase">Run {item.run} ended</div>;
    case "card":
      return (
        <Card size="sm" className="max-w-2xl ring-primary/30" role="group" aria-label="Question for you">
          <CardContent className="flex flex-col gap-3">
            <p>{item.question}</p>
            {item.answer === null ? (
              <div className="flex flex-wrap gap-2">
                {(item.options.length ? item.options : ["OK"]).map((option, index) => (
                  <Button key={option} variant={index === 0 ? "default" : "outline"} size="sm" onClick={() => onAnswer(item.id, option)}>
                    {option}
                  </Button>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground">You answered: {item.answer}</p>
            )}
          </CardContent>
        </Card>
      );
    case "turnEnded":
      return item.stopReason === "end_turn" ? null : (
        <div className="self-center text-[0.7rem] tracking-wide text-muted-foreground uppercase">Turn {item.stopReason}</div>
      );
    case "error":
      return (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert">
          {item.message}
        </div>
      );
    case "setting": {
      const { change, undoneBy } = item;
      return (
        <div className="rounded-2xl bg-muted/60 px-3 py-2 text-xs" role="note" aria-label={`Setting ${change.key} changed`}>
          <div className="flex items-center gap-2">
            <span className={kindClass}>setting</span>
            <span className="min-w-0 flex-1 truncate">
              {change.undoes === null ? (
                <>
                  <code>{change.key}</code> {settingValue(change.before)} → {settingValue(change.after)}
                </>
              ) : (
                <>
                  Undid change {change.undoes}: <code>{change.key}</code> is {settingValue(change.after)} again
                </>
              )}
            </span>
            {change.undoes === null && undoneBy === null && onUndo ? (
              <Button variant="outline" size="xs" onClick={() => onUndo(change.id)}>
                Undo
              </Button>
            ) : null}
            {undoneBy !== null ? <span className="text-muted-foreground">undone</span> : null}
          </div>
          {change.undoes === null ? <p className="mt-1 text-muted-foreground">{change.reason}</p> : null}
        </div>
      );
    }
  }
}

const STATE: Record<WorkerRow["state"], string> = {
  queued: "queued",
  running: "running",
  done: "done",
  failed: "failed",
  stopped: "stopped",
};

function files(count: number): string {
  return count === 1 ? "1 file changed" : `${count} files changed`;
}

const STATE_CLASS: Record<WorkerRow["state"], string> = {
  queued: "bg-muted text-muted-foreground",
  running: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  done: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  failed: "bg-destructive/10 text-destructive",
  stopped: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
};

function Worker({
  worker,
  open,
  onToggle,
  onStop,
  onAnswer,
}: {
  worker: WorkerRow;
  open: boolean;
  onToggle(): void;
  onStop(): void;
  onAnswer: Props["onAnswer"];
}) {
  const live = worker.state === "queued" || worker.state === "running";
  const label = `${worker.role} ${worker.id} on ${worker.provider}`;
  return (
    <li className="rounded-2xl border bg-card" data-state={worker.state}>
      <div className="flex items-center gap-2 pr-2">
        <button
          type="button"
          className="grid flex-1 grid-cols-[1rem_6rem_1fr_auto_8rem] items-center gap-3 rounded-2xl px-3 py-2 text-left text-sm"
          aria-expanded={open}
          aria-label={`${open ? "Hide" : "Show"} ${label}`}
          onClick={onToggle}
        >
          <IconChevronRight className={cn("size-3.5 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden />
          <span className="font-medium">{worker.role}</span>
          <span className="truncate text-muted-foreground">
            {worker.provider}
            {worker.model ? ` · ${worker.model}` : ""}
          </span>
          <Badge className={STATE_CLASS[worker.state]}>{STATE[worker.state]}</Badge>
          <span className="text-right text-xs text-muted-foreground">{worker.role === "builder" ? files(worker.files.length) : ""}</span>
        </button>
        {live && (
          <Button variant="outline" size="xs" aria-label={`Stop ${label}`} onClick={onStop}>
            Stop
          </Button>
        )}
      </div>
      {open && (
        <div className="flex flex-col gap-2 border-t px-4 py-3" role="region" aria-label={`Transcript of ${label}`}>
          {worker.items.length === 0 && <p className="text-sm text-muted-foreground">Nothing yet.</p>}
          {worker.items.map((item, index) => (
            <Item key={index} item={item} onAnswer={onAnswer} />
          ))}
          {worker.files.length > 0 && (
            <ul className="list-disc pl-5 text-xs" aria-label="Files changed">
              {worker.files.map((file) => (
                <li key={file}>
                  <code>{file}</code>
                </li>
              ))}
            </ul>
          )}
          {worker.report !== null && worker.state !== "done" && <p className="text-sm text-muted-foreground">{worker.report}</p>}
          <p className="text-xs text-muted-foreground">
            {`${worker.inputTokens.toLocaleString("en")} in / ${worker.outputTokens.toLocaleString("en")} out`}
          </p>
        </div>
      )}
    </li>
  );
}

export function ThreadPage({ view, onSend, onStop, onAnswer, onStopWorker, onUndoSetting, error, choice, onChoice }: Props) {
  const [draft, setDraft] = useState("");
  const [openWorker, setOpenWorker] = useState<string | null>(null);
  const { run } = view;
  const itemsRef = useRef<HTMLDivElement>(null);
  // New entries arrive at the bottom; keep them in sight.
  useEffect(() => {
    const items = itemsRef.current;
    if (items) items.scrollTop = items.scrollHeight;
  }, [view.items.length]);
  const send = () => {
    const message = draft.trim();
    if (!message) return;
    onSend(message);
    setDraft("");
  };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-col gap-1 border-b px-8 py-3">
        <div className="flex items-center gap-3">
          <h2 className="min-w-0 truncate font-heading text-sm font-semibold">{view.meta.title}</h2>
          {run.run ? (
            <>
              <Badge variant="secondary" className="font-normal" aria-label="Run" title={`Run ${run.run}`}>
                {run.journey ?? "no journey"} · {run.stage ?? "no stage"}
              </Badge>
              <Badge className={PHASE_CLASS[run.phase]}>{run.paused ? `${PHASE[run.phase]} · paused` : PHASE[run.phase]}</Badge>
            </>
          ) : (
            <Badge variant="outline" className="font-normal text-muted-foreground" aria-label="Run">
              No run has begun
            </Badge>
          )}
          <span className="ml-auto shrink-0 text-xs text-muted-foreground" aria-label="Thread details">
            {view.meta.project ? folderName(view.meta.project) : "no project"} ·{" "}
            {`${compact(view.inputTokens)} in / ${compact(view.outputTokens)} out`}
          </span>
        </div>
        {view.plan.length > 0 && (
          <details className="group text-xs" aria-label="Task list">
            <summary className={cn(foldSummary, "-ml-1.5")}>
              <Chevron />
              <span>task list · {view.plan.length} steps</span>
            </summary>
            <ol className="mt-1 ml-5 list-decimal space-y-0.5 text-muted-foreground">
              {view.plan.map((entry, index) => (
                <li key={index}>{entry}</li>
              ))}
            </ol>
          </details>
        )}
      </header>
      {view.workers.length > 0 && (
        <section className="max-h-[45%] overflow-y-auto border-b px-8 py-3" aria-label="Workers">
          <ul className="mx-auto flex max-w-3xl flex-col gap-2">
            {view.workers.map((worker, index) => {
              const key = `${index}-${worker.id}`;
              return (
                <Worker
                  key={key}
                  worker={worker}
                  open={openWorker === key}
                  onToggle={() => setOpenWorker(openWorker === key ? null : key)}
                  onStop={() => onStopWorker(worker.id)}
                  onAnswer={onAnswer}
                />
              );
            })}
          </ul>
        </section>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-8" ref={itemsRef}>
        <div className="mx-auto flex max-w-3xl flex-col gap-3 pt-6 pb-10">
          {view.items.map((item, index) => (
            <Item key={index} item={item} onAnswer={onAnswer} onUndo={onUndoSetting} />
          ))}
          {view.turnRunning && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary/60" />
                <span className="relative inline-flex size-2 rounded-full bg-primary" />
              </span>
              Working…
            </div>
          )}
        </div>
      </div>
      <footer className="relative px-8 pb-5">
        {/* The conversation fades under the composer instead of ending at a hard line. */}
        <div className="pointer-events-none absolute inset-x-0 -top-8 h-8 bg-gradient-to-t from-background to-transparent" />
        <div className="mx-auto flex max-w-3xl flex-col gap-2">
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex flex-col rounded-3xl border bg-card shadow-sm transition-shadow focus-within:border-ring/60 focus-within:shadow-md">
            <Textarea
              className="max-h-60 min-h-14 rounded-3xl border-0 bg-transparent px-4 pt-3.5 shadow-none focus-visible:ring-0 dark:bg-transparent"
              aria-label="Message"
              value={draft}
              placeholder={view.turnRunning ? "The agent is working…" : "Message the main agent"}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                // Enter sends; Shift+Enter is a new line, and nothing sends while a turn runs.
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  if (!view.turnRunning) send();
                }
              }}
            />
            <div className="flex items-center gap-2 px-2.5 pb-2.5">
              <ChoiceMenus meta={view.meta} choice={choice} onChoice={onChoice} />
              <span className="ml-auto text-[0.7rem] text-muted-foreground/70">Enter sends · Shift+Enter new line</span>
              {view.turnRunning ? (
                <Button variant="destructive" size="icon-sm" className="rounded-full" aria-label="Stop" onClick={onStop}>
                  <IconPlayerStopFilled />
                </Button>
              ) : (
                <Button size="icon-sm" className="rounded-full" aria-label="Send" onClick={send} disabled={!draft.trim()}>
                  <IconArrowUp />
                </Button>
              )}
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
