import { isNews } from "./projects/news";
import { NewsItem } from "./projects/NewsItem";
import { plain } from "@/lib/plain";
import { ApprovalDetails } from "./ApprovalDetails";
import { settingLabel } from "./settingText";
import { PlanSteps } from "./PlanSteps";
import { SkillText } from "@/components/skill-picker";
import { MessageTools } from "./MessageTools";
import { elapsed } from "./Working";
import { short, compact, argumentsLine } from "./threadLabels";
import { type ComponentProps, createContext, type ReactNode, memo, useContext, useState } from "react";
import type { ThreadItem } from "../contracts/ThreadItem";
import { PlanRouting } from "./ProjectButton";
import { IconChevronRight, IconMinus, IconPlayerPlay, IconX } from "@tabler/icons-react";
import { RenderFrame } from "@/components/render-frame";
import { Markdown } from "@/components/markdown";
import { DiffRows, MediaGroups } from "@/components/media";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn, providerName } from "@/lib/utils";
import { hasOpenQuestion } from "./WorkCard";

/** `"a"` reads as a, and a missing value as unset. */
function settingValue(json: string | null): string {
  if (json === null) return "unset";
  return short(json.startsWith('"') ? (JSON.parse(json) as string) : json, 60);
}

export const HistoryItem = memo(Item);

interface ItemProps {
  item: ThreadItem;
  /** Spec 70: puts one of the user's messages back in the composer to change and send again. */
  onEdit?(text: string): void;
  onAnswer: (card: string, answer: string) => void;
  onDismiss?: (card: string) => void;
  onUndo?: (change: number) => void;
}

type CardItem = Extract<ThreadItem, { type: "card" }>;
type Reply = { text: string; deferred: boolean };

const Replies = createContext<{
  drafts: Map<string, Reply>;
  update(id: string, reply: Reply): void;
} | null>(null);

export function ThreadReplies({ children }: { children: ReactNode }) {
  const [drafts, setDrafts] = useState(() => new Map<string, Reply>());
  const update = (id: string, reply: Reply) => {
    setDrafts(previous => new Map(previous).set(id, reply));
  };
  return <Replies.Provider value={{ drafts, update }}>{children}</Replies.Provider>;
}

/**
 * Spec 69: a question from the agent, its options one per row, a typed answer, and a close button.
 * Spec 71: a plan is a question too: its steps, Run it, or the change the user wants.
 */
function Question({ item, onAnswer, onDismiss }: { item: CardItem; onAnswer: (card: string, answer: string) => void; onDismiss?: (card: string) => void }) {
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
      <Button data-card={item.id} data-thread-entry="question" data-thread-at={item.at} variant="outline" className="w-full justify-start" onClick={() => setDeferred(false)}>
        <span className="truncate">Deferred · {item.question}</span>
        <span className="ml-auto">Review</span>
      </Button>
    );
  }
  return (
    <Card data-card={item.id} tabIndex={-1} data-thread-entry="question" data-thread-at={item.at} size="sm" className={cn("outline-none focus-visible:ring-2", permission ? "rounded-2xl ring-amber-500/50 dark:ring-amber-400/40" : "ring-primary/30")} role="group" aria-label={plan ? "Plan for you" : "Question for you"}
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
        <div className="relative">
          <div className="flex min-w-0 flex-col gap-0.5 pt-0.5">
            {plan && <span className="text-[0.7rem] font-medium tracking-wide text-primary uppercase">Plan</span>}
            {item.approval ? <ApprovalDetails approval={item.approval} /> : <p className="pr-14 font-medium wrap-anywhere pointer-coarse:pr-20">{item.question}</p>}
          </div>
          {/* Over the corner, so only the first line gives them room. */}
          <div className="absolute top-0 right-0 flex gap-1">
            {!plan && (
              <Button variant="ghost" size="icon-xs" className="-mt-0.5 text-muted-foreground" aria-label="Decide later" title="Decide later (Esc)" onClick={() => setDeferred(true)}>
                <IconMinus />
              </Button>
            )}
            {onDismiss && (
              <Button variant="ghost" size="icon-xs" className="-mt-0.5 -mr-1 text-muted-foreground" aria-label="Close question" title={plan ? "Close without approval" : "Close without answering"} onClick={() => onDismiss(item.id)}>
                <IconX />
              </Button>
            )}
          </div>
        </div>
        {plan && <PlanSteps steps={item.steps} />}
        <div className={cn("flex gap-2", plan || permission ? "flex-wrap items-center" : "flex-col")}>
          {item.options.map((option, index) => (
            <Button
              key={option}
              variant={plan ? "default" : "outline"}
              className={cn("h-auto justify-start gap-3 py-2 text-left font-normal whitespace-normal", plan ? "min-h-8 w-fit py-1" : permission ? "min-w-20 justify-center rounded-lg py-1.5 text-center font-medium" : "w-full")}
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
        {plan && (
          <details>
            <summary className={foldSummary}><Chevron />More choices</summary>
            <div className="mt-2 flex flex-col gap-2">
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => onAnswer(item.id, "Reject plan")}>Reject plan</Button>
                <Button variant="ghost" size="sm" onClick={() => setDeferred(true)}>Decide later</Button>
              </div>
              <PlanRouting revise={(message) => onAnswer(item.id, message)} />
            </div>
          </details>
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
      <Input className="pointer-coarse:h-10" aria-label="Your answer" value={text} onChange={(event) => setText(event.target.value)} placeholder={placeholder} />
      <Button type="submit" size="sm" variant={text.trim() ? "default" : "outline"} disabled={!text.trim()}>
        {button}
      </Button>
    </form>
  );
}

/** On a touch screen the time and buttons under a message come with a tap, so they do not stand under each one. */
function Tappable({ children, ...rest }: ComponentProps<"div">) {
  const [tapped, setTapped] = useState(false);
  return (
    <div {...rest} data-tapped={tapped || undefined} onClick={(event) => {
      // A tap that opens or picks something is not for the message, and neither is marking text.
      if (!(event.target as HTMLElement).closest("a,button,summary,input,pre,[role=button]") && !window.getSelection()?.toString()) setTapped(!tapped);
    }}>
      {children}
    </div>
  );
}

export function Item({ item, onAnswer, onDismiss, onUndo, onEdit }: ItemProps) {
  switch (item.type) {
    case "aside":
      return (
        <div className="flex flex-col gap-3 text-[0.9375rem]" data-thread-entry="result" data-thread-at={item.at}>
          <div className="max-w-[80%] self-end rounded-2xl rounded-br-md bg-primary px-4 py-2.5 whitespace-pre-wrap wrap-anywhere text-primary-foreground">{item.question}</div>
          {item.answer === null ? <span role="status" className="text-sm text-muted-foreground">Reading…</span>
            : <Markdown text={item.answer || "No answer returned."} />}
        </div>
      );
    case "user": {
      if (isNews(item.text)) return <NewsItem text={item.text} at={item.at} />;
      const bubble = item.text && (
        <div className="rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-[0.9375rem] leading-relaxed whitespace-pre-wrap wrap-anywhere text-primary-foreground"><SkillText text={item.text} /></div>
      );
      // Spec 68: what the user attached sits above their bubble, on the same side.
      return (
        <Tappable className="group/message -mb-3 flex max-w-[80%] flex-col items-end gap-1.5 self-end" data-kind="user" data-thread-entry="user">
          {item.attachments.length > 0 && (
            <MediaGroups groups={[{ folder: null, files: item.attachments, total: item.attachments.filter((file) => file.kind !== "file").length }]} compact />
          )}
          {bubble}
          {item.steered && <span className="text-[0.7rem] text-muted-foreground">Added during the turn</span>}
          <MessageTools author="user" text={item.text} at={item.at} className="-mt-1" onEdit={onEdit && item.text ? () => onEdit(item.text) : undefined} />
        </Tappable>
      );
    }
    case "render":
      return <div className="min-w-0 max-w-3xl" data-thread-entry="result" data-thread-at={item.at}><RenderFrame key={item.id} id={item.id} title={item.title} height={item.height} /></div>;
    case "agent":
      return (
        <Tappable className="group/message flex max-w-3xl flex-col gap-3 text-[0.9375rem]" data-kind="agent" data-thread-entry="result" data-thread-at={item.at}>
          {item.text && <Markdown text={item.text} />}
          <MediaGroups groups={item.media} />
          <DiffRows diffs={item.diffs} />
          {item.text && <MessageTools author="agent" text={item.text} at={item.at} className="-mt-2 -ml-1.5" />}
        </Tappable>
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
                {item.inputTokens + item.outputTokens > 0 && <span className="max-sm:hidden">{` · ${compact(item.inputTokens)} in / ${compact(item.outputTokens)} out`}</span>}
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
          <p className="min-w-0 whitespace-pre-wrap wrap-anywhere">{plain(item.message)}</p>
        </div>
      );
    case "setting": {
      const { change, undoneBy } = item;
      return (
        <div className="flex items-baseline gap-2 px-1.5 text-xs text-muted-foreground" role="note" data-thread-entry="decision" aria-label={`Setting ${change.key} changed`}>
          <span className="min-w-0 flex-1 wrap-anywhere">
              {change.undoes === null ? (
                <>
                  Changed <span className="text-foreground" title={change.key}>{settingLabel(change.key)}</span> {settingValue(change.before)} → {settingValue(change.after)}
                  {change.reason && <> · <span>{change.reason}</span></>}
                </>
              ) : (
                <>
                  <span className="text-foreground" title={change.key}>{settingLabel(change.key)}</span> is {settingValue(change.after)} again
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
      );
    }
  }
}
