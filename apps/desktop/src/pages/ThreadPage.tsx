import { createContext, Fragment, type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Bookmarks, MessageBookmark, ThreadNavigation, useDraft, useThreadNavigation } from "./ThreadNavigation";

import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { ThreadChoice } from "../contracts/ThreadChoice";
import type { MediaFile } from "../contracts/MediaFile";
import type { PlaybookCommand } from "../contracts/PlaybookCommand";
import type { ThreadItem } from "../contracts/ThreadItem";
import type { Trust } from "../contracts/Trust";
import type { ThreadView } from "../contracts/ThreadView";
import { PlanRouting, ProjectButton, ProjectRouting, type ProjectApi } from "./ProjectButton";
import { IconArrowDown, IconArrowUp, IconCheck, IconChevronDown, IconChevronRight, IconCopy, IconPencil, IconPlayerPlay, IconPlayerStopFilled, IconRepeat, IconX } from "@tabler/icons-react";

import { RenderFrame } from "@/components/render-frame";
import { VisualPinContext } from "@/components/visual-pin";
import { Markdown } from "@/components/markdown";
import { AnnotationContext } from "@/components/annotate";
import { AttachButton, DiffRows, DropZone, MediaContext, MediaGroups, PendingFiles, type MediaActions, type Pending } from "@/components/media";
import { ErrorText } from "@/components/page";
import { ThreadHold } from "@/components/thread-hold";
import { IconPlayerPause } from "@tabler/icons-react";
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
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RAISED } from "@/lib/glass";
import { cn, providerName, settingName } from "@/lib/utils";

import { hasOpenQuestion, WorkCard, WorkChip } from "./WorkCard";
import { ReviewDialog, useThreadReview, type LoadArtifact, type LoadReview } from "./ThreadReview";

interface Props {
  projectApi?: ProjectApi;
  view: ThreadView;
  onReview?: LoadReview;
  onArtifact?: LoadArtifact;
  onStartReview?(): Promise<void>;
  /** Lucas's message with the files attached to it (spec 68). */
  /** Spec 73: `other` while a turn runs: wait if Send goes into the turn, or the other way round. */
  onSend(message: string, attachments: MediaFile[], other?: boolean): void | Promise<boolean>;
  /** Saves a pasted, dropped or picked file so it can go with the next message. */
  onAttach(file: File): Promise<MediaFile>;
  /** URLs and the system's apps for the media the thread shows. */
  media: Omit<MediaActions, "thumbnails" | "tableRows">;
  /** Stops the turn; the messages that waited for it come back for the composer. */
  onStop(): Promise<string[]>;
  onPause?(id: string): Promise<void>;
  onResume?(id: string, guidance: string): Promise<void>;
  onUndoBuilder?(id: string, worker: string): Promise<void>;
  /** Spec 69: stops the turn so the waiting messages go now. */
  onSteer(): void;
  /** Spec 69: takes a waiting message back; its text, or null when it already went. */
  onUnqueue(index: number): Promise<string | null>;
  onAnswer(card: string, answer: string): void;
  /** Spec 69: closes a question without answering it. */
  onDismiss(card: string): void;
  onStopWorker(worker: string): void;
  /** Spec 71: Lucas's words for one worker. */
  onMessageWorker?(worker: string, text: string): void;
  /** Spec 71: a worker's task again, on `model` or the role's. */
  onRestartWorker?(worker: string, model: string | null): void;
  /** Spec 71: the main agent goes on in a fresh session. */
  onCompact?(): void;
  onUndoSetting(change: number): void;
  error: string | null;
  /** What the thread's provider offers, from the probe; none when the probe has not seen it. */
  choice: MainAgentChoice | null;
  /** Spec 58: a new model, thought level or trust level, from the next turn on. */
  onChoice(choice: ThreadChoice): void;
  /** Spec 70: the providers that can be the main agent, to switch to mid-thread. */
  agents?: MainAgentChoice[];
  onSwitchAgent?(provider: string, model?: string | null): void;
  /** Spec 70: the playbooks `/` offers. */
  playbooks?: PlaybookCommand[];
  /** Spec 70: a new thread with the same project and first message. */
  onRerun?(): void;
  /** The window buttons sit at the header's right end, so the header leaves them room. */
  headerInset?: boolean;
}


/** What kind of work a journey is, in plain words; the journey's own name stays in the hover. */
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

function status(run: ThreadView["run"]): string {
  const phase = run.paused ? "paused" : PHASE[run.phase];
  const kind = run.journey ? WORK_KIND[run.journey] : undefined;
  return kind ? `${kind} · ${phase}` : phase.charAt(0).toUpperCase() + phase.slice(1);
}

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

/** 18200 reads as 18.2k. */
function compact(count: number): string {
  return count < 1000 ? String(count) : `${(count / 1000).toFixed(1).replace(/\.0$/, "")}k`;
}

const TRUST_LABEL: Record<ThreadView["meta"]["trust"], string> = { ask: "Ask me", standard: "Auto", full: "Full" };

const TRUST_ORDER: Trust[] = ["ask", "standard", "full"];

/** Spec 73: what Enter and Ctrl+Enter do now. */
function sendHint(view: ThreadView): string {
  if (!view.turnRunning) return "Enter sends · Shift+Enter new line";
  return view.followUp === "steer" ? "Enter adds to this turn · Ctrl+Enter after it" : "Enter sends after this turn · Ctrl+Enter adds to it";
}

const chip = "font-normal data-popup-open:bg-muted";

/** The composer's two chips: the agent's model and the trust level. Reasoning is the provider's (spec 63). */
function ChoiceMenus({
  meta,
  choice,
  onChoice,
  agents = [],
  onSwitchAgent,
  busy = false,
}: {
  meta: ThreadView["meta"];
  choice: MainAgentChoice | null;
  onChoice(choice: ThreadChoice): void;
  agents?: MainAgentChoice[];
  onSwitchAgent?(provider: string, model?: string | null): void;
  /** A turn runs, so another provider can take over only after it. */
  busy?: boolean;
}) {
  const others = agents.filter((agent) => agent.installed && agent.provider !== meta.provider);
  const current: ThreadChoice = { model: meta.model, thoughtLevel: meta.thoughtLevel, trust: meta.trust };
  const models = choice?.models ?? [];
  const modelName = models.find((option) => option.id === meta.model)?.name ?? meta.model ?? "default";
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="secondary" size="xs" className={chip} aria-label="Model" />}>
          {providerName(meta.provider)} · {modelName}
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
          {onSwitchAgent &&
            others.map((agent) => {
              // Spec 73: a model of another provider hands the thread over to it with that model.
              const offered = agent.models.length > 0 ? agent.models : [{ id: "", name: "Default model" }];
              const why = !agent.available ? (agent.reason ?? undefined) : busy ? "After this turn" : undefined;
              return (
                <Fragment key={agent.provider}>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup aria-label={providerName(agent.provider)}>
                    <DropdownMenuLabel>{providerName(agent.provider)}</DropdownMenuLabel>
                    <DropdownMenuRadioGroup value="" onValueChange={(model: string) => onSwitchAgent(agent.provider, model || null)}>
                      {offered.map((option) => (
                        <DropdownMenuRadioItem key={option.id} value={option.id} disabled={!agent.available || busy} title={why}>
                          {option.name}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuGroup>
                </Fragment>
              );
            })}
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
  ask: "follows every Agent OS step and asks before every change",
  standard: "runs on its own; asks only before merge, deploy, force-push, deleting data or sending messages",
  full: "asks nothing",
};

/** `"a"` reads as a, and a missing value as unset. */
function settingValue(json: string | null): string {
  if (json === null) return "unset";
  return short(json.startsWith('"') ? (JSON.parse(json) as string) : json, 60);
}

interface ItemProps {
  item: ThreadItem;
  /** Spec 70: puts one of Lucas's messages back in the composer to change and send again. */
  onEdit?(text: string): void;
  onAnswer: Props["onAnswer"];
  onDismiss?: Props["onDismiss"];
  onUndo?: Props["onUndoSetting"];
}

/** 18:42 today, or "9 Dec 18:42" on another day; the ledger's time in Lucas's own zone. */
function clockTime(at: string): string | null {
  const when = new Date(at);
  if (!at || Number.isNaN(when.getTime())) return null;
  const time = when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return when.toDateString() === new Date().toDateString() ? time : `${when.toLocaleDateString([], { day: "numeric", month: "short" })} ${time}`;
}

/** Spec 69: a message's time and a copy button, shown while the pointer is on the message. */
function MessageTools({ text, at, className, onEdit, author }: { text: string; at: string; className?: string; onEdit?(): void; author: "user" | "agent" }) {
  const [copied, setCopied] = useState(false);
  const time = clockTime(at);
  return (
    <div className={cn("flex h-6 items-center gap-1 text-[0.7rem] text-muted-foreground opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100 has-[[data-bookmarked]]:opacity-100", className)}>
      {time && <span title={new Date(at).toLocaleString()}>{time}</span>}
      <MessageBookmark author={author} at={at} text={text} />
      {onEdit && (
        <Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label="Edit and send again" title="Edit and send again" onClick={onEdit}>
          <IconPencil />
        </Button>
      )}
      {text && (
        <Button
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground"
          aria-label={copied ? "Copied" : "Copy message"}
          onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true))}
          onMouseLeave={() => setCopied(false)}
        >
          {copied ? <IconCheck /> : <IconCopy />}
        </Button>
      )}
    </div>
  );
}

type CardItem = Extract<ThreadItem, { type: "card" }>;
type Reply = { text: string; deferred: boolean };

const Replies = createContext<{
  drafts: Map<string, Reply>;
  update(id: string, reply: Reply): void;
} | null>(null);

function ThreadReplies({ children }: { children: ReactNode }) {
  const [drafts, setDrafts] = useState(() => new Map<string, Reply>());
  const update = (id: string, reply: Reply) => {
    setDrafts(previous => new Map(previous).set(id, reply));
  };
  return <Replies.Provider value={{ drafts, update }}>{children}</Replies.Provider>;
}

/** Spec 71: a proposed plan's steps, numbered. */
function PlanSteps({ steps, muted }: { steps: string[]; muted?: boolean }) {
  return (
    <ol className={cn("flex flex-col gap-1 text-sm", muted && "text-muted-foreground")} aria-label="Plan steps">
      {steps.map((step, index) => (
        <li key={index} className="flex gap-2.5">
          <span className="w-4 shrink-0 text-right text-xs leading-5 text-muted-foreground tabular-nums">{index + 1}.</span>
          <span className="min-w-0 flex-1 leading-5">{step}</span>
        </li>
      ))}
    </ol>
  );
}

/**
 * Spec 69: a question from the agent, its options one per row, a typed answer, and a close button.
 * Spec 71: a plan is a question too: its steps, Run it, or the change Lucas wants.
 */
function Question({ item, onAnswer, onDismiss }: { item: CardItem; onAnswer: Props["onAnswer"]; onDismiss?: Props["onDismiss"] }) {
  const plan = item.steps.length > 0;
  const replies = useContext(Replies);
  if (!replies) throw new Error("Missing thread replies");
  const { text, deferred } = replies.drafts.get(item.id) ?? { text: "", deferred: false };
  const setDeferred = (next: boolean) => replies.update(item.id, { text, deferred: next });
  const permission = !plan && item.options.length === 2 && item.options[0] === "Allow" && item.options[1] === "Refuse";
  if (item.answer !== null) {
    const approved = plan && item.answer === "Run it";
    return (
      <div data-thread-entry="answered" data-thread-at={item.at} className="flex flex-col gap-1 rounded-2xl bg-muted/50 px-4 py-2.5 text-sm" role="group" aria-label={plan ? "Answered plan" : "Answered question"}>
        <p className="text-muted-foreground">{plan ? `Plan: ${item.question}` : item.question}</p>
        {plan && (
          <details className="group">
            <summary className={foldSummary}>
              <Chevron />
              {item.steps.length === 1 ? "1 step" : `${item.steps.length} steps`}
            </summary>
            <div className="mt-1.5">
              <PlanSteps steps={item.steps} muted />
            </div>
          </details>
        )}
        <p>
          {item.auto ? (
            <>
              <span className="text-muted-foreground">Answered for you with the recommendation:</span> {item.answer}
            </>
          ) : item.dismissed ? (
            <span className="text-muted-foreground">{plan ? "Closed without approval" : "Closed without an answer"}</span>
          ) : plan && item.answer === "Reject plan" ? (
            <>You rejected the plan</>
          ) : approved ? (
            <>You approved the plan</>
          ) : plan ? (
            <>You asked for changes: {item.answer}</>
          ) : (
            <>You answered: {item.answer}</>
          )}
        </p>
      </div>
    );
  }
  if (deferred) {
    return (
      <Button data-thread-entry="question" data-thread-at={item.at} variant="outline" className="w-full justify-start" onClick={() => setDeferred(false)}>
        <span className="truncate">Deferred · {item.question}</span>
        <span className="ml-auto">Review</span>
      </Button>
    );
  }
  return (
    <Card data-thread-entry="question" data-thread-at={item.at} size="sm" className={permission ? "rounded-2xl ring-amber-500/50 dark:ring-amber-400/40" : "ring-primary/30"} role="group" aria-label={plan ? "Plan for you" : "Question for you"}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        if ((event.target as HTMLElement).closest("input,textarea,[contenteditable=true]")) return;
        if (event.key === "Escape") {
          event.preventDefault();
          setDeferred(true);
        } else if (!permission && !plan && /^[1-9]$/.test(event.key)) {
          const choice = item.options[Number(event.key) - 1];
          if (choice !== undefined) {
            event.preventDefault();
            onAnswer(item.id, choice);
          }
        }
      }}
    >
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-start gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5 pt-0.5">
            {plan && <span className="text-[0.7rem] font-medium tracking-wide text-primary uppercase">Plan</span>}
            {permission && <span className="text-xs font-medium text-amber-800 dark:text-amber-300">Requires your approval</span>}
            <p className="font-medium wrap-anywhere">{item.question}</p>
          </div>
          {onDismiss && (
            <Button variant="ghost" size="icon-xs" className="-mt-0.5 -mr-1 text-muted-foreground" aria-label="Close question" title={plan ? "Close without approval" : "Close without answering"} onClick={() => onDismiss(item.id)}>
              <IconX />
            </Button>
          )}
        </div>
        {plan && <PlanSteps steps={item.steps} />}
        {plan && <PlanRouting revise={(message) => onAnswer(item.id, message)} />}
        <div className={cn("flex gap-2", plan || permission ? "flex-wrap items-center" : "flex-col")}>
          {item.options.map((option, index) => (
            <Button
              key={option}
              variant={plan ? "default" : "outline"}
              className={cn("h-auto justify-start gap-3 py-2 text-left font-normal whitespace-normal", plan ? "w-fit" : permission ? "min-w-20 justify-center rounded-lg py-1.5 text-center font-medium" : "w-full")}
              onClick={() => onAnswer(item.id, option)}
            >
              {plan ? (
                <IconPlayerPlay data-icon="inline-start" />
              ) : permission ? null : (
                <span className="w-3 shrink-0 text-xs text-muted-foreground tabular-nums" aria-hidden>
                  {index + 1}
                </span>
              )}
              <span className="min-w-0 flex-1">{option}</span>
              {!plan && option === item.recommended && <span className="shrink-0 text-[0.7rem] text-muted-foreground">Recommended</span>}
            </Button>
          ))}
          <div className="flex flex-wrap items-center gap-2 self-start">
            {plan && <Button variant="outline" size="sm" onClick={() => onAnswer(item.id, "Reject plan")}>Reject plan</Button>}
            <Button variant="ghost" size="sm" onClick={() => setDeferred(true)}>Decide later</Button>
            {plan && <span className="text-xs text-muted-foreground">Requires your approval</span>}
          </div>
        </div>
        {!permission && (
          <FreeAnswer
            text={text}
            setText={next => replies.update(item.id, { text: next, deferred: false })}
            placeholder={plan ? "Or say what to change" : item.options.length ? "Or write your own answer" : "Your answer"}
            button={plan ? "Change" : "Answer"}
            onAnswer={(text) => onAnswer(item.id, plan && ["Run it", "Reject plan"].includes(text) ? `Change: ${text}` : text)}
          />
        )}
      </CardContent>
    </Card>
  );
}

// A fold reads as one quiet line with a chevron that turns when it opens.
const foldSummary =
  "flex w-fit max-w-full cursor-pointer list-none items-center gap-1 rounded-lg px-1.5 py-0.5 text-xs text-muted-foreground transition-colors select-none hover:bg-muted hover:text-foreground [&::-webkit-details-marker]:hidden";
const foldBody = "mt-1 mb-2 ml-3 flex flex-col gap-1.5 border-l pl-3";

function Chevron() {
  return <IconChevronRight className="size-3 shrink-0 transition-transform [[open]>summary>&]:rotate-90" aria-hidden />;
}

const kindClass = "shrink-0 font-mono text-[0.7rem] tracking-wide text-muted-foreground uppercase";

function FreeAnswer({ text, setText, onAnswer, placeholder, button }: {
  text: string;
  setText(text: string): void;
  onAnswer(text: string): void;
  placeholder: string;
  button: string;
}) {
  const send = () => {
    if (text.trim()) onAnswer(text.trim());
  };
  return (
    <form
      className="flex gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <Input aria-label="Your answer" value={text} onChange={(event) => setText(event.target.value)} placeholder={placeholder} />
      <Button type="submit" size="sm" variant={text.trim() ? "default" : "outline"} disabled={!text.trim()}>
        {button}
      </Button>
    </form>
  );
}

function Item({ item, onAnswer, onDismiss, onUndo, onEdit }: ItemProps) {
  switch (item.type) {
    case "user": {
      const bubble = item.text && (
        <div className="rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap wrap-anywhere text-primary-foreground">{item.text}</div>
      );
      // Spec 68: what Lucas attached sits above his bubble, on the same side.
      return (
        <div className="group/message -mb-3 flex max-w-[80%] flex-col items-end gap-1.5 self-end" data-kind="user" data-thread-entry="user">
          {item.attachments.length > 0 && (
            <MediaGroups groups={[{ folder: null, files: item.attachments, total: item.attachments.filter((file) => file.kind !== "file").length }]} compact />
          )}
          {bubble}
          {item.steered && <span className="text-[0.7rem] text-muted-foreground">Added during the turn</span>}
          <MessageTools author="user" text={item.text} at={item.at} className="-mt-1" onEdit={onEdit && item.text ? () => onEdit(item.text) : undefined} />
        </div>
      );
    }
    case "render":
      return <div className="min-w-0 max-w-3xl" data-thread-entry="result" data-thread-at={item.at}><RenderFrame key={item.id} id={item.id} title={item.title} height={item.height} /></div>;
    case "agent":
      return (
        <div className="group/message flex max-w-3xl flex-col gap-3 text-[15px]" data-kind="agent" data-thread-entry="result" data-thread-at={item.at}>
          {item.text && <Markdown text={item.text} />}
          <MediaGroups groups={item.media} />
          <DiffRows diffs={item.diffs} />
          {item.text && <MessageTools author="agent" text={item.text} at={item.at} className="-mt-2 -ml-1.5" />}
        </div>
      );
    case "thought":
      return <div data-thread-entry="thought" className="text-xs text-muted-foreground italic">{item.text}</div>;
    case "tool":
      return (
        <div className="flex items-baseline gap-2 text-xs text-muted-foreground" data-kind="tool" data-thread-entry="tool">
          <span className={kindClass}>{item.kind || "tool"}</span>
          <span className="min-w-0 flex-1 truncate font-mono" title={item.title}>{short(item.title)}</span>
          <span className="shrink-0 text-muted-foreground">{item.status}</span>
        </div>
      );
    case "harnessTool":
      return (
        <details className="group text-xs" data-kind="harness" data-thread-entry="tool">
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
        <details className="group" data-kind="activity" open={hasOpenQuestion(item.steps) || undefined}>
          <summary className={foldSummary}>
            <Chevron />
            <span className="truncate" title={item.summary}>{item.summary}</span>
          </summary>
          <div className={foldBody}>
            {item.steps.map((step, index) => (
              <Item key={index} item={step} onAnswer={onAnswer} onDismiss={onDismiss} onUndo={onUndo} />
            ))}
          </div>
        </details>
      );
    case "turn":
      return (
        <details className="group" data-kind="turn" open={hasOpenQuestion(item.items) || undefined}>
          <summary className={foldSummary}>
            <Chevron />
            <span className="truncate" title={item.summary}>{item.summary}</span>
            {/* Spec 70: how long the turn ran and what it spent. */}
            {item.seconds !== null && (
              <span className="ml-auto shrink-0 pl-1 text-muted-foreground tabular-nums" title={`${item.inputTokens} tokens in, ${item.outputTokens} out`}>
                · {elapsed(item.seconds)}
                {item.inputTokens + item.outputTokens > 0 && ` · ${compact(item.inputTokens)} in / ${compact(item.outputTokens)} out`}
              </span>
            )}
          </summary>
          <div className={cn(foldBody, "gap-2 [&_[data-kind=agent]]:text-sm [&_[role=note]]:rounded-xl [&_[role=note]]:px-3 [&_[role=note]]:py-1.5 [&_[role=note]]:text-xs")}>
            {item.items.map((inner, index) => (
              <Item key={index} item={inner} onAnswer={onAnswer} onDismiss={onDismiss} onUndo={onUndo} />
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
          aria-label={`Gate ${item.decision}`} data-thread-entry="decision"
        >
          <strong className="font-medium">{item.decision === "refused" ? "Not allowed" : "Asked you"}</strong> {item.subject}
          <p className="mt-1 text-xs opacity-80">{item.reason}</p>
        </div>
      );
    // Spec 72: Agent OS's own bookkeeping is not the thread's news.
    case "stage":
      return null;
    case "agentChanged":
      return (
        <div className="self-center text-[0.7rem] tracking-wide text-muted-foreground uppercase">
          {providerName(item.to)} takes over from {providerName(item.from)}
        </div>
      );
    case "runEnded":
      return null;
    case "card":
      return <Question item={item} onAnswer={onAnswer} onDismiss={onDismiss} />;
    case "compacted":
      return (
        <div className="self-center text-[0.7rem] tracking-wide text-muted-foreground uppercase">
          {item.auto ? "Context was full" : "Compacted"} · {providerName(item.provider)} goes on in a fresh session
        </div>
      );
    case "turnEnded":
      return item.stopReason === "end_turn" ? null : (
        <div className="self-center text-[0.7rem] tracking-wide text-muted-foreground uppercase">Turn {item.stopReason}</div>
      );
    case "error":
      return (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/25 bg-red-500/5 px-4 py-3 text-sm" role="alert" data-thread-entry="result">
          <span className="mt-1.5 size-2 shrink-0 rounded-full bg-red-500" aria-hidden />
          <p className="min-w-0 whitespace-pre-wrap wrap-anywhere">{item.message}</p>
        </div>
      );
    case "setting": {
      const { change, undoneBy } = item;
      return (
        <div className="rounded-xl border-l-2 border-foreground/15 bg-muted/40 px-3 py-2 text-xs" role="note" data-thread-entry="decision" aria-label={`Setting ${change.key} changed`}>
          <div className="flex items-center gap-2">
            <span className={kindClass}>setting</span>
            <span className="min-w-0 flex-1 wrap-anywhere">
              {change.undoes === null ? (
                <>
                  <span title={change.key}>{settingName(change.key)}</span> {settingValue(change.before)} → {settingValue(change.after)}
                </>
              ) : (
                <>
                  Undid change {change.undoes}: <span title={change.key}>{settingName(change.key)}</span> is {settingValue(change.after)} again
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

/** 75 reads as 1:15, an hour and more as 1:02:05. */
function elapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** Spec 69: the running line: how long the turn has run and the step it is on. */
function Working({ startedAt, now }: { startedAt: string | null; now: string | null }) {
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const started = startedAt ? new Date(startedAt).getTime() : NaN;
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground" aria-live="polite" aria-label="Working">
      <span className="relative flex size-2 shrink-0">
        <span className="absolute inline-flex size-full motion-safe:animate-pulse rounded-full bg-primary/40 ring-2 ring-primary/20" />
        <span className="relative inline-flex size-2 rounded-full bg-primary" />
      </span>
      <span className="shrink-0">Working</span>
      {!Number.isNaN(started) && <span aria-live="off" className="shrink-0 tabular-nums">· {elapsed((clock - started) / 1000)}</span>}
      {now && <span className="min-w-0 truncate font-mono text-xs" title={now}>· {now}</span>}
    </div>
  );
}

/** Spec 69: what the agent is writing or thinking, before it is a message. */
function LiveWords({ live }: { live: NonNullable<ThreadView["live"]> }) {
  if (live.thought) {
    const text = live.text.replace(/\s+/g, " ").trim();
    return <div className="truncate text-xs text-muted-foreground italic" data-kind="live-thought">{text.length > 160 ? `…${text.slice(-160)}` : text}</div>;
  }
  return (
    <div className="flex max-w-3xl flex-col gap-3 text-[15px]" data-kind="live">
      <Markdown text={live.text} />
    </div>
  );
}

/** Spec 71: 12k, 1.2M. */
function tokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (count >= 1000) return `${Math.round(count / 1000)}k`;
  return String(count);
}

/**
 * Spec 71: a small ring that fills as the main agent's context does. A click shows the numbers,
 * and Compact when no turn runs.
 */
function ContextMeter({ view, onCompact }: { view: ThreadView; onCompact?: () => void }) {
  const share = view.context && view.context.size > 0 ? Math.min(1, view.context.used / view.context.size) : null;
  const radius = 6;
  const around = 2 * Math.PI * radius;
  const tone = share === null ? "text-muted-foreground/40" : share >= 0.85 ? "text-red-500" : share >= 0.6 ? "text-amber-500" : "text-primary";
  const busy = view.turnRunning || view.workers.some((worker) => worker.state === "running" || worker.state === "queued");
  const label = share === null ? "Context: not reported yet" : `Context ${Math.round(share * 100)}% full`;
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="ghost" size="icon-xs" className="rounded-full" aria-label={label} title={label} />}>
        <svg viewBox="0 0 16 16" className={cn("size-4 -rotate-90", tone)} aria-hidden>
          <circle cx="8" cy="8" r={radius} fill="none" stroke="currentColor" strokeOpacity={0.2} strokeWidth="2" strokeDasharray={share === null ? "2 2" : undefined} />
          {share !== null && (
            <circle cx="8" cy="8" r={radius} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray={`${share * around} ${around}`} />
          )}
        </svg>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-72 gap-2 rounded-2xl p-3 text-xs">
        <p className="font-medium">{share === null ? "Context" : `Context ${Math.round(share * 100)}% full`}</p>
        <p className="text-muted-foreground">
          {view.context
            ? `${tokens(view.context.used)} of ${tokens(view.context.size)} tokens in ${providerName(view.meta.provider)}'s session.`
            : `${providerName(view.meta.provider)} has not reported its context in this session yet.`}
        </p>
        <p className="text-muted-foreground">{`This thread so far: ${tokens(view.inputTokens)} in / ${tokens(view.outputTokens)} out.`}</p>
        {onCompact && (
          <div className="flex flex-col gap-1.5 border-t pt-2">
            <p className="text-muted-foreground">Compact starts a fresh session that reads the latest messages and the task list first. The run and its workers stay.</p>
            <Button size="xs" variant="outline" className="w-fit" disabled={busy} onClick={onCompact} title={busy ? "Wait until the turn and the workers are done" : undefined}>
              Compact
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Spec 71: minutes since a time, for "nothing new for 12 min". */
function minutesSince(at: string | null): number | null {
  const then = at ? new Date(at).getTime() : NaN;
  return Number.isNaN(then) ? null : Math.max(0, Math.floor((Date.now() - then) / 60_000));
}

export const CONTINUE_MESSAGE = "Continue where you stopped: Harness closed before your last turn finished. Check the task list and your workers with gate_status and wait_workers, then go on.";
export const NUDGE_MESSAGE = "Nothing has happened in this thread for a while. If you are stuck, say what blocks you; otherwise go on, and check your workers with wait_workers.";

export function ThreadPage({
  projectApi,
  view,
  onReview,
  onArtifact,
  onStartReview,
  onSend,
  onAttach,
  media,
  onStop,
  onPause,
  onResume,
  onUndoBuilder,
  onSteer,
  onUnqueue,
  onAnswer,
  onDismiss,
  onStopWorker,
  onMessageWorker,
  onRestartWorker,
  onCompact,
  onUndoSetting,
  error,
  choice,
  onChoice,
  agents,
  onSwitchAgent,
  playbooks = [],
  onRerun,
  headerInset = false,
}: Props) {
  const threadId = view.meta.id;
  const [pinned, pin] = useState<string | null>(null);
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const visual = useMemo(() => ({ pinned, pin, panel }), [pinned, panel]);
  const [pausing, setPausing] = useState(false);
  const [pauseError, setPauseError] = useState("");
  const held = Boolean(view.run.userPaused);
  const activeWork = view.turnRunning || view.workers.some((worker) => worker.state === "running" || worker.state === "queued");
  const pause = async () => {
    if (!onPause) return;
    setPausing(true);
    setPauseError("");
    try {
      await onPause(threadId);
    } catch (reason) {
      setPauseError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPausing(false);
    }
  };
  const [draft, setDraft, restoreDraft] = useDraft(threadId);
  const navigation = useThreadNavigation(threadId);
  const [showJump, setShowJump] = useState(false);
  // Spec 70: the earlier message being changed, and the highlighted `/` command.
  const [editing, setEditing] = useState<string | null>(null);
  const [pick, setPick] = useState(0);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const slash = /^\/[\w-]*$/.test(draft) ? draft.slice(1).toLowerCase() : null;
  const commands = slash === null ? [] : playbooks.filter((command) => command.name.toLowerCase().startsWith(slash));
  const complete = (command: PlaybookCommand) => {
    setDraft(`/${command.name} `);
    setPick(0);
  };
  const [pending, setPending] = useState<Pending[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const actions = useMemo<MediaActions>(() => ({ ...media, thumbnails: view.thumbnails, tableRows: view.tableRows }), [media, view.thumbnails, view.tableRows]);
  // Spec 68: each file is saved as it is added, so sending only names files already on disk.
  const save = async (file: File, note = "") => {
    setAttachError(null);
    const saved = await onAttach(file);
    const preview = URL.createObjectURL(file);
    setPending((known) => [...known, { file: saved, preview }]);
    if (note) setDraft([draft, note].filter(Boolean).join("\n\n"));
  };
  const attach = (files: File[]) => {
    for (const file of files) {
      save(file).catch((failure: unknown) => setAttachError(failure instanceof Error ? failure.message : String(failure)));
    }
  };
  const remove = (path: string) =>
    setPending((known) => {
      const gone = known.find((entry) => entry.file.path === path);
      if (gone) URL.revokeObjectURL(gone.preview);
      return known.filter((entry) => entry.file.path !== path);
    });
  // A stable component, so an open transcript keeps its state while the view updates.
  const WorkerItem = useMemo(() => ({ item }: { item: ThreadItem }) => <Item item={item} onAnswer={onAnswer} />, [onAnswer]);
  const block = view.run.blocked;
  const [startingReview, setStartingReview] = useState(false);
  const refreshed = useRef<string | null>(null);
  useEffect(() => {
    if (!block?.refreshReview || !block.worker || !onStartReview || held || view.turnRunning || refreshed.current === block.worker) return;
    refreshed.current = block.worker;
    setStartingReview(true);
    void onStartReview().finally(() => setStartingReview(false));
  }, [block, held, onStartReview, view.turnRunning]);
  const reviewing = block?.reviewState === "queued" || block?.reviewState === "running";
  const reviewed = !block?.refreshReview && block?.reviewState === "done";
  const blockTitle = block?.reviewState === "queued" ? "Independent review queued"
    : block?.reviewState === "running" ? "Independent review in progress"
    : reviewed ? "Review returned"
    : block?.needsReview ? "Waiting for review"
    : "Verification blocked";
  const review = useThreadReview(view, onReview, onArtifact);
  const hasWork = view.workers.length > 0 || view.plan.length > 0 || view.subagents.length > 0
    || Boolean(view.run.acceptance || view.run.qualityIssue || (review && (view.run.run || view.meta.project)));
  const itemsRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // Follows the bottom while Lucas is there; scrolling up to read leaves him where he is.
  const atBottom = useRef(true);
  const readHistory = useCallback(() => { atBottom.current = false; }, []);
  const toBottom = () => {
    const items = itemsRef.current;
    if (items) items.scrollTop = items.scrollHeight;
    atBottom.current = true;
    setShowJump(false);
  };
  // New entries arrive at the bottom; keep them in sight, unless Lucas has scrolled up to read.
  useLayoutEffect(() => {
    if (atBottom.current) toBottom();
  }, [view.items.length, view.queued.length]);
  // Images load after their message is in place and make it taller.
  useEffect(() => {
    const items = itemsRef.current;
    const content = contentRef.current;
    if (!items || !content || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (atBottom.current) items.scrollTop = items.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);
  const send = (other = false) => {
    if (held || pausing) return;
    const typed = draft.trim();
    if (!typed && pending.length === 0) return;
    // Spec 70: a changed earlier message says which one it replaces, so the agent redoes from there.
    const message = editing !== null && typed ? `Instead of my earlier message ("${short(editing, 80)}"), I mean:\n\n${typed}` : typed;
    const files = pending.map((entry) => entry.file);
    const sent = other && view.turnRunning ? onSend(message, files, true) : onSend(message, files);
    sent?.then((accepted) => {
      if (accepted) return;
      restoreDraft(message);
      setPending((known) => [...pending, ...known]);
    });
    setDraft("");
    setPending([]);
    setEditing(null);
    toBottom();
  };
  const edit = (text: string) => {
    setEditing(text);
    setDraft(text);
    composerRef.current?.focus();
  };
  // Text taken back from the queue or a stopped turn goes before what Lucas has typed.
  const takeBack = (texts: string[]) => {
    const back = texts.filter(Boolean);
    if (back.length) setDraft([...back, draft].filter(Boolean).join("\n\n"));
  };
  const lastSent = [...view.items].reverse().find((item): item is Extract<ThreadItem, { type: "user" }> => item.type === "user");
  const failed = !view.turnRunning && view.items.at(-1)?.type === "error" && lastSent?.text;
  const ready = Boolean(draft.trim()) || pending.length > 0;
  return (
    // The thread measures its own width, so the worker card folds the same beside any sidebar.
    <ThreadReplies>
    <ProjectRouting id={threadId} api={projectApi}>
    <MediaContext.Provider value={actions}>
      <AnnotationContext.Provider value={save}>
    <div className="@container flex h-full min-h-0 flex-col">
      <header className={cn("relative flex min-h-12 shrink-0 items-center gap-2 border-b border-foreground/8 pl-12 pr-2 @max-[34rem]:flex-wrap @max-[34rem]:gap-y-1 @max-[34rem]:pt-2 @max-[34rem]:pb-2", headerInset && "pr-36")} data-tauri-drag-region>
        <h2
          data-tauri-drag-region
          className="min-w-0 truncate font-heading text-sm font-semibold @max-[34rem]:order-last @max-[34rem]:-ml-8 @max-[34rem]:shrink-0 @max-[34rem]:basis-[calc(100cqw-2rem)]"
          title={[
            view.meta.project ?? "no project",
            `${compact(view.inputTokens)} in / ${compact(view.outputTokens)} out`,
            view.run.run ? `${status(view.run)} (run ${view.run.run}, ${view.run.journey ?? "no journey"}, ${view.run.stage ?? "no stage"})` : null,
            view.meta.title,
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          {view.meta.title}
        </h2>
        {view.isolatedWorktree && (
          <span className="shrink-0 rounded border border-current/20 px-1.5 py-0.5 text-xs text-muted-foreground @max-[34rem]:order-last @max-[34rem]:-ml-8"
            title={`Changes stay in this checkout until you integrate them.\n${view.meta.project}`}>
            Separate worktree
          </span>
        )}
        {projectApi?.projectContext && <ProjectButton api={projectApi} meta={view.meta} />}
        {navigation.button}
        {hasWork && (
          <WorkChip view={view} review={review} onOpen={pinned ? () => pin(null) : undefined} Item={WorkerItem} onStop={onStopWorker} onMessage={onMessageWorker} onRestart={onRestartWorker} models={agents} className="ml-auto @min-[56rem]:hidden" />
        )}
      </header>
      <div className="flex min-h-0 flex-1 flex-col @min-[56rem]:flex-row">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <ThreadNavigation navigation={navigation} thread={threadId} items={view.items} content={contentRef} onNavigate={readHistory} />
          {/* The conversation fades out under the composer instead of ending at a hard line. */}
          <div
            className={cn("min-h-0 flex-1 overflow-y-auto px-4 sm:px-8", !pinned && "fade-bottom")}
            ref={itemsRef}
            onScroll={(event) => {
              const items = event.currentTarget;
              atBottom.current = items.scrollHeight - items.scrollTop - items.clientHeight < 48;
              setShowJump(!atBottom.current);
            }}
          >
            <div className="mx-auto flex max-w-3xl flex-col gap-3 pt-6 pb-10 [&_[data-thread-match]]:rounded-lg [&_[data-thread-match]]:outline-2 [&_[data-thread-match]]:outline-offset-4 [&_[data-thread-match]]:outline-primary/50" ref={contentRef}>
              <Bookmarks.Provider value={navigation.bookmarks}>
                <VisualPinContext.Provider value={visual}>
                  {view.items.map((item, index) => (
                    <Item key={item.type === "card" ? `card:${item.id}` : index} item={item} onAnswer={onAnswer} onDismiss={onDismiss} onUndo={onUndoSetting} onEdit={edit} />
                  ))}
                </VisualPinContext.Provider>
              </Bookmarks.Provider>
              {failed && !held && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => onSend(lastSent.text, [])}>
                    Try again
                  </Button>
                  {lastSent.attachments.length > 0 && <span className="text-xs text-muted-foreground">Only the text will be sent again.</span>}
                </div>
              )}
              {view.interrupted && !block && !view.turnRunning && !held && (
                <div className="flex flex-wrap items-center gap-3 rounded-xl border border-teal-600/25 bg-teal-500/5 px-4 py-3 text-sm" role="status" aria-label="Interrupted">
                  <span className="flex-auto basis-48">Harness closed before this turn finished.</span>
                  <Button size="sm" onClick={() => onSend(CONTINUE_MESSAGE, [])}>
                    <IconPlayerPlay data-icon="inline-start" />
                    Continue
                  </Button>
                </div>
              )}
              {block && !view.turnRunning && (
                <section role="status" aria-label="Run blocked" className={cn(
                  "rounded-xl border px-4 py-3 text-sm",
                  reviewing ? "border-teal-600/25 bg-teal-500/5" : "border-amber-500/30 bg-amber-500/5",
                )}>
                  <h3 className="font-semibold">{blockTitle}</h3>
                  <p className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap wrap-anywhere">
                    {block.reason}
                  </p>
                  {reviewed && !held && (
                    <p className="mt-2 text-xs text-muted-foreground">Continuing asks the agent to fix P1 and P2 findings and report P3 only.</p>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-3 empty:hidden">
                    {block.needsReview && !reviewing && !held && onStartReview && (
                      <Button size="sm" variant={reviewed ? "outline" : "default"} disabled={startingReview} onClick={() => {
                        setStartingReview(true);
                        void onStartReview().finally(() => setStartingReview(false));
                      }}>
                        {reviewed ? "Review again" : "Start review"}
                      </Button>
                    )}
                    {reviewed && !held && (
                      <Button size="sm" onClick={() => onSend("Fix all P1 and P2 findings, report P3 only, then refresh the evidence and continue.", [])}>
                        Continue with findings
                      </Button>
                    )}
                    {block.pullRequest && (
                      <a className="text-teal-800 underline underline-offset-4 dark:text-teal-300" href={block.pullRequest} target="_blank" rel="noreferrer">View PR</a>
                    )}
                  </div>
                </section>
              )}
              {!block && !view.turnRunning && onRerun && view.items.some((item) => item.type === "turn") && (
                // Spec 70: the same work again in a fresh thread, for runs Lucas repeats.
                <Button variant="ghost" size="xs" className="-mt-1 w-fit text-muted-foreground" onClick={onRerun} title="A new thread with the same project and first message">
                  <IconRepeat data-icon="inline-start" />
                  Run again in a new thread
                </Button>
              )}
              {view.turnRunning && view.live && <LiveWords live={view.live} />}
              {view.turnRunning && <Working startedAt={view.turnStartedAt} now={view.live && !view.live.thought ? null : view.now} />}
              {view.repeatedFailure && !held && (
                <div role="status" aria-label="Repeated failures" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm">
                  <span className="min-w-0 flex-auto basis-48 wrap-anywhere">
                    {view.repeatedFailure.worker && <strong className="block text-xs font-medium text-amber-900 dark:text-amber-300">Worker {view.repeatedFailure.worker}</strong>}
                    {view.repeatedFailure.title} failed {view.repeatedFailure.count} times in a row.
                  </span>
                  <Button size="sm" variant="outline" onClick={() => {
                    const worker = view.repeatedFailure?.worker;
                    if (worker) onStopWorker(worker);
                    else if (view.turnRunning) void onStop().then(takeBack);
                  }}>
                    {view.repeatedFailure.worker ? "Stop worker" : "Stop turn"}
                  </Button>
                </div>
              )}
              {view.stalled && !held && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm" role="status" aria-label="Seems stuck">
                  <span className="flex-auto basis-44">
                    <strong className="font-medium">{`Nothing new for ${minutesSince(view.lastActivityAt) ?? "a few"} min`}</strong>
                    <span className="block text-xs text-muted-foreground">The agent may be stuck. Nudge it for an update.</span>
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      onSend(NUDGE_MESSAGE, []);
                      // A message sent during a turn waits; the nudge should go now.
                      if (view.turnRunning) onSteer();
                    }}
                  >
                    Nudge
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-red-700 dark:text-red-300"
                    title="Stop this thread’s active turn and all running or queued workers"
                    onClick={() => {
                      for (const worker of view.workers) if (worker.state === "running" || worker.state === "queued") onStopWorker(worker.id);
                      if (view.turnRunning) void onStop().then(takeBack);
                    }}
                  >
                    Stop
                  </Button>
                </div>
              )}
              {view.queued.map((text, index) => (
                <div key={index} className="flex max-w-[80%] flex-col items-end gap-1 self-end" aria-label="Waiting message">
                  <div className="rounded-2xl rounded-br-md border border-primary/25 bg-primary/10 px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap wrap-anywhere text-foreground">{text}</div>
                  <div className="flex flex-wrap items-center justify-end gap-1 text-xs text-muted-foreground">
                    <span className="mr-1">{held ? "Included when you resume" : "Sends when this turn ends"}</span>
                    {/* Spec 69: steer: stop the turn so this goes now. */}
                    <Button variant="ghost" size="xs" className="h-5 px-1.5 text-[0.7rem]" onClick={onSteer} disabled={held || pausing}>
                      Send now
                    </Button>
                    <Button variant="ghost" size="xs" className="h-5 px-1.5 text-[0.7rem]" onClick={() => void onUnqueue(index).then((back) => takeBack(back ? [back] : []))}>
                      Edit
                    </Button>
                    <Button variant="ghost" size="icon-xs" className="size-5" aria-label="Remove waiting message" onClick={() => void onUnqueue(index)}>
                      <IconX />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <footer className="relative px-4 pb-5 sm:px-8">
            {showJump && (
              <Button
                variant="secondary"
                size="xs"
                className={cn("absolute -top-9 left-1/2 z-10 -translate-x-1/2 rounded-full shadow-sm", RAISED)}
                onClick={() => {
                  const items = itemsRef.current;
                  items?.scrollTo({ top: items.scrollHeight, behavior: "smooth" });
                  atBottom.current = true;
                  setShowJump(false);
                }}
              >
                <IconArrowDown data-icon="inline-start" />
                Latest
              </Button>
            )}
            <div className="mx-auto flex max-w-3xl flex-col gap-2">
              {error && <ErrorText className="max-h-32 overflow-auto whitespace-pre-wrap wrap-anywhere">{error}</ErrorText>}
              {pausing && !held && <p role="status" className="px-3 text-sm">Pausing. Wait for the agent, workers and checks to stop before editing.</p>}
              {pauseError && <ErrorText className="max-h-32 overflow-auto whitespace-pre-wrap wrap-anywhere">{pauseError}</ErrorText>}
              {held && onResume && (
                <ThreadHold
                  key={threadId}
                  id={threadId}
                  stopping={activeWork || pausing}
                  undoBuilder={view.undoBuilder}
                  files={view.workers.find((worker) => worker.id === view.undoBuilder)?.files}
                  onResume={onResume}
                  onUndoBuilder={onUndoBuilder}
                />
              )}
              {editing !== null && (
                <div className="flex items-center gap-2 px-3 text-xs text-muted-foreground">
                  <IconPencil className="size-3.5" />
                  <span className="min-w-0 flex-1 truncate">Changing an earlier message; the agent redoes from it</span>
                  <Button
                    variant="ghost"
                    size="xs"
                    className="h-5 px-1.5"
                    onClick={() => {
                      setEditing(null);
                      setDraft("");
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              )}
              {attachError && <ErrorText className="max-h-32 overflow-auto whitespace-pre-wrap wrap-anywhere">{attachError}</ErrorText>}
              {!held && <DropZone className={cn("@container/composer relative flex flex-col rounded-2xl transition-shadow focus-within:ring-2 focus-within:ring-teal-600/50", RAISED)} onFiles={attach}>
                {commands.length > 0 && (
                  // Spec 70: `/` offers the agent-os playbooks.
                  <div className={cn("absolute bottom-full left-0 z-20 mb-2 w-80 overflow-hidden rounded-2xl p-1 text-sm", RAISED, "bg-popover")} role="listbox" aria-label="Playbooks">
                    {commands.map((command, index) => (
                      <button
                        key={command.name}
                        type="button"
                        role="option"
                        aria-selected={index === pick % commands.length}
                        className="flex w-full items-baseline gap-2 rounded-xl px-2.5 py-1.5 text-left aria-selected:bg-foreground/10"
                        onMouseDown={(event) => {
                          event.preventDefault();
                          complete(command);
                        }}
                      >
                        <span className="font-mono text-xs">/{command.name}</span>
                        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{command.description}</span>
                      </button>
                    ))}
                  </div>
                )}
                <PendingFiles pending={pending} onRemove={remove} />
                <Textarea
                  ref={composerRef}
                  className="max-h-60 min-h-14 rounded-2xl border-0 bg-transparent px-4 pt-3.5 text-[15px] shadow-none md:text-[15px] focus-visible:ring-0 dark:bg-transparent"
                  aria-label="Message"
                  value={draft}
                  placeholder={!view.turnRunning ? "Message the main agent" : view.followUp === "steer" ? "Add to what it is doing" : "Add a message; it goes when this turn ends"}
                  onChange={(event) => setDraft(event.target.value)}
                  onPaste={(event) => {
                    // A pasted screenshot arrives as a file; pasted text stays text.
                    const files = Array.from(event.clipboardData?.files ?? []);
                    if (files.length) {
                      event.preventDefault();
                      attach(files);
                      return;
                    }
                    // Spec 70: a long paste, such as a log, goes as a text file instead.
                    const text = event.clipboardData?.getData("text/plain") ?? "";
                    if (view.pasteAsFileLines > 0 && text.split("\n").length >= view.pasteAsFileLines) {
                      event.preventDefault();
                      attach([new File([text], "pasted.txt", { type: "text/plain" })]);
                    }
                  }}
                  onKeyDown={(event) => {
                    if (commands.length > 0) {
                      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                        event.preventDefault();
                        setPick((at) => (at + (event.key === "ArrowDown" ? 1 : commands.length - 1)) % commands.length);
                        return;
                      }
                      if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) {
                        event.preventDefault();
                        const chosen = commands[pick % commands.length];
                        if (chosen) complete(chosen);
                        return;
                      }
                    }
                    // Spec 69: Up in an empty box brings back the last message, to send again or change.
                    if (event.key === "ArrowUp" && !draft && lastSent?.text) {
                      event.preventDefault();
                      setDraft(lastSent.text);
                      return;
                    }
                    // Enter sends, also while a turn runs (spec 73: into the turn or after it, as
                    // threads.followUp says; Ctrl+Enter does the other); Shift+Enter is a new line.
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      send(event.ctrlKey || event.metaKey);
                    }
                  }}
                />
                <div className="flex flex-wrap items-center gap-2 px-2.5 pb-2.5">
                  <AttachButton onFiles={attach} />
                  <ChoiceMenus meta={view.meta} choice={choice} onChoice={onChoice} agents={agents} onSwitchAgent={onSwitchAgent} busy={view.turnRunning} />
                  <ContextMeter view={view} onCompact={onCompact} />
                  <span className="min-w-0 flex-1 text-right text-xs text-balance text-muted-foreground @max-[32rem]/composer:order-last @max-[32rem]/composer:flex-none @max-[32rem]/composer:basis-full @max-[32rem]/composer:text-center" title={sendHint(view)}>{sendHint(view)}</span>
                  <div className="ml-auto flex items-center gap-2">
                    {onPause && (activeWork || view.undoBuilder) && (
                      <Button variant="ghost" size="icon-sm" className="rounded-full" aria-label="Pause and take over" title="Pause the agent and workers to edit the project yourself" disabled={pausing} onClick={() => void pause()}>
                        <IconPlayerPause />
                      </Button>
                    )}
                    {view.turnRunning && (
                      <Button variant="ghost" size="icon-sm" className="rounded-full text-destructive" aria-label="Stop" onClick={() => void onStop().then(takeBack)}>
                        <IconPlayerStopFilled />
                      </Button>
                    )}
                    {(!view.turnRunning || ready) && (
                      <Button size="icon-sm" className="rounded-full" aria-label="Send" onClick={() => send()} disabled={!ready}>
                        <IconArrowUp />
                      </Button>
                    )}
                  </div>
                </div>
              </DropZone>}
            </div>
          </footer>
        </div>
        {pinned && (
          <aside aria-label="Pinned visual" className="order-first flex shrink-0 flex-col px-6 pt-3 @min-[56rem]:order-last @min-[56rem]:w-[min(42%,36rem)] @min-[56rem]:pb-6 @min-[56rem]:pl-0">
            <div className="mb-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>Pinned visual</span>
              {hasWork && <Button variant="ghost" size="xs" className="hidden @min-[56rem]:inline-flex" onClick={() => pin(null)}>Show work</Button>}
            </div>
            <div ref={setPanel} className="pinned-content h-[var(--visual-height,28dvh)] max-h-[28dvh] min-h-0 @min-[56rem]:h-auto @min-[56rem]:max-h-none @min-[56rem]:flex-1" />
          </aside>
        )}
        {/* Keep open worker transcripts when a visual temporarily occupies the panel. */}
        <aside
          className={cn(
            // The card is pinned to the right edge, so while its column grows it slides in whole instead of being cut off.
            "hidden shrink-0 justify-end overflow-x-hidden overflow-y-auto transition-[width,opacity] duration-150 ease-out motion-reduce:transition-none",
            !pinned && "@min-[56rem]:flex",
            hasWork ? "w-78 opacity-100" : "w-0 opacity-0",
          )}
        >
          {hasWork && (
            <div className="shrink-0 py-6 pr-6">
              <WorkCard view={view} review={review} Item={WorkerItem} onStop={onStopWorker} onMessage={onMessageWorker} onRestart={onRestartWorker} models={agents} />
            </div>
          )}
        </aside>
        {review && <ReviewDialog review={review} title={view.meta.title} />}
      </div>
    </div>
      </AnnotationContext.Provider>
    </MediaContext.Provider>
    </ProjectRouting>
    </ThreadReplies>
  );
}
