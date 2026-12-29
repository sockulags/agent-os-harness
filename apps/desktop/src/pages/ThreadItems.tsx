import { editorInstruction } from "@/studio/agent";
import { ActivityItems, ReasoningText } from "./ReasoningText";
import { FeedbackContext, Receipt, useSwipe } from "./projects/ProjectFeedback";
import { Roster } from "./projects/squad/Squad";
import { unpack } from "./projects/feedback";
import { fromChat, isNews } from "./projects/news";
import { ChatMessage, NewsItem } from "./projects/NewsItem";
import { plain } from "@/lib/plain";
import { ApprovalDetails, approvalTitle, FIRST, LATER, permissionAnswer, pressed } from "./ApprovalDetails";
import { settingLabel } from "./settingText";
import { PlanSteps, SwapProvider } from "./PlanSteps";
import type { UsageSource } from "./ProviderUsage";
import { SkillText } from "@/components/skill-picker";
import { MessageTools } from "./MessageTools";
import { short, argumentsLine, settingValue } from "./threadLabels";
import { type ComponentProps, createContext, type ReactNode, memo, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ThreadItem } from "../contracts/ThreadItem";
import { PlanRouting } from "./ProjectButton";
import { IconChevronRight, IconPlayerPlay } from "@tabler/icons-react";
import { RenderFrame } from "@/components/render-frame";
import { Markdown } from "@/components/markdown";
import { ReplyChanges } from "./ReplyChanges";
import { MediaGroups } from "@/components/media";
import { PicturesContext, withoutDrawn } from "@/components/visual/pictures";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { RAISED } from "@/lib/glass";
import { cn, providerName } from "@/lib/utils";
import { CloseQuestion } from "@/components/decision-inbox";
import { AnsweredSet, QuestionSetForm } from "@/components/question-set";
import { answeredCount, splitAnswers } from "@/lib/questionSet";
import { putOff, usePutOff } from "@/lib/later";
import { hasOpenQuestion } from "./work-status";
import { cardTitle, typedAnswer } from "./waiting";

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

interface RepliesValue {
  drafts: Map<string, string>;
  /** Whether a question waits for later, which the thread list knows too. */
  later(id: string): boolean;
  defer(id: string, later: boolean): void;
  update(id: string, reply: string): void;
  /** The open question that the message field answers, so that its card needs no field of its own. */
  inComposer?: string;
  /** What is not done yet, for the user who is asked to allow something. */
  unfinished?: ReactNode;
  /** Leads to the changes behind it. */
  seeWork?: ReactNode;
  /** Where a plan can see which of its providers have little left. */
  usage?: UsageSource;
}
const Replies = createContext<RepliesValue | null>(null);

/** What the user has begun to answer, and which questions wait for later. */
export function useReplies(thread: string): RepliesValue {
  const [drafts, setDrafts] = useState(() => new Map<string, string>());
  const update = useCallback((id: string, reply: string) => {
    setDrafts(previous => new Map(previous).set(id, reply));
  }, []);
  const isPutOff = usePutOff();
  return useMemo(() => ({
    drafts, update,
    later: (id: string) => isPutOff(thread, id),
    defer: (id: string, later: boolean) => putOff(thread, id, later),
  }), [drafts, update, isPutOff, thread]);
}

export const ThreadReplies = Replies.Provider;

export const isPermission = ({ steps, options }: Pick<CardItem, "steps" | "options">) =>
  steps.length === 0 && options.length === 2 && options[0] === "Allow" && options[1] === "Refuse";

/**
 * Spec 69: a question from the agent, its options one per row, a typed answer, and a close button.
 * Spec 71: a plan is a question too: its steps, Run it, or the change the user wants.
 */
/** When an answered card last folded, which moves the cards under it. */
let moved = -Infinity;

function Question({ item, onAnswer, onDismiss }: { item: CardItem; onAnswer: (card: string, answer: string) => void; onDismiss?: (card: string) => void }) {
  const plan = item.steps.length > 0;
  const replies = useContext(Replies);
  if (!replies) throw new Error("Missing thread replies");
  const text = replies.drafts.get(item.id) ?? "";
  const deferred = replies.later(item.id);
  const setDeferred = (next: boolean) => replies.defer(item.id, next);
  const permission = isPermission(item);
  // The options come first, so the field waits until it is asked for.
  const [writing, setWriting] = useState(!plan && item.options.length === 0);
  const [chosen, setChosen] = useState<string | null>(null);
  const open = item.answer === null;
  const was = useRef(open);
  useLayoutEffect(() => {
    if (was.current && !open) moved = performance.now();
    was.current = open;
  }, [open]);
  const pick = (option: string) => { setChosen(option); onAnswer(item.id, option); };
  // What cannot be taken back stands last.
  const lasting = permission && permissionAnswer("Allow", item.approval).variant !== "default";
  if (item.answer !== null) {
    const approved = plan && item.answer === "Run it";
    const frame = { "data-thread-entry": "answered", "data-thread-at": item.at, role: "group", className: "flex flex-col gap-1 rounded-2xl bg-muted/50 px-4 py-2.5 text-sm" };
    if (item.set && splitAnswers(item.set, item.answer)) return <div {...frame} aria-label="Answered questions"><AnsweredSet set={item.set} answer={item.answer} /></div>;
    return (
      <div {...frame} aria-label={plan ? "Answered plan" : "Answered question"}>
        <p className="text-muted-foreground">{plan ? `Plan: ${item.question}` : item.approval ? approvalTitle(item.approval) : item.question}</p>
        {item.approval && <code className="font-mono text-xs text-muted-foreground wrap-anywhere">{item.approval.subject}</code>}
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
            <>You answered: {pressed(item.answer, item.approval)}</>
          )}
        </p>
      </div>
    );
  }
  if (deferred) {
    return (
      <Button data-card={item.id} data-thread-entry="question" data-thread-at={item.at} variant="outline" className="w-full justify-start" onClick={() => setDeferred(false)}>
        <span className="truncate"><span className="text-muted-foreground">For later · </span>{cardTitle(item)}</span>
        <span className="ml-auto">{item.set ? `${answeredCount(item.id, item.set)} of ${item.set.questions.length} answered · Show` : "Show"}</span>
      </Button>
    );
  }
  return (
    <Card data-card={item.id} tabIndex={-1} data-thread-entry="question" data-thread-at={item.at} size="sm" className={cn("outline-none focus-visible:ring-2", "rounded-2xl ring-amber-600/80 dark:ring-amber-400/65", RAISED)} role="group" aria-label={plan ? "Plan for you" : item.set ? "Questions for you" : "Question for you"}
      // A second tap on the card above must not answer the one that takes its place.
      onClickCapture={(event) => { if (event.detail > 0 && performance.now() - moved < SETTLE) event.stopPropagation(); }}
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
            pick(choice);
          }
        }
      }}
    >
      {item.set ? <CardContent><QuestionSetForm card={item.id} set={item.set} onAnswer={(answer) => onAnswer(item.id, answer)} onLater={() => setDeferred(true)} /></CardContent> : <CardContent className="flex flex-col gap-3">
        <div className="flex min-w-0 flex-col gap-1 pt-0.5">
          {item.approval ? <ApprovalDetails approval={item.approval} /> : plan ? <>
            <p className="text-[0.9375rem] font-medium">Approve this plan?</p>
            <p className="text-sm wrap-anywhere">{item.question}</p>
          </> : <p className="text-[0.9375rem] font-medium wrap-anywhere">{item.question}</p>}
        </div>
        {plan && <PlanSteps steps={item.steps} source={replies.usage} />}
        {plan && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 max-sm:justify-between max-sm:gap-x-1 max-sm:not-has-[details[open]]:flex-nowrap">
            <details className="max-w-full min-w-0 open:basis-full">
              <summary className={cn(foldSummary, "min-h-6 max-sm:min-h-10 max-sm:max-w-none whitespace-nowrap pointer-coarse:min-h-10")}><Chevron />Change agents</summary>
              <div className="mt-2"><PlanRouting steps={item.steps} revise={(message) => onAnswer(item.id, message)} /></div>
            </details>
            <SwapProvider steps={item.steps} source={replies.usage} onChange={(text) => onAnswer(item.id, typedAnswer(item, text))} />
          </div>
        )}
        {permission && replies.unfinished}
        <div className={cn("flex gap-2", permission ? "flex-wrap items-center max-sm:grid max-sm:grid-cols-2 max-sm:items-stretch" : plan ? "flex-wrap items-center max-sm:flex-col max-sm:items-stretch" : "flex-col")}>
          {/* What is not done yet makes waiting the sound answer. */}
          {permission && replies.unfinished && <Button className="h-auto rounded-lg py-1.5 whitespace-normal max-sm:col-span-2" title="The agent waits, then asks again with the result" onClick={() => onAnswer(item.id, LATER)}>{FIRST}</Button>}
          {(lasting ? [...item.options].reverse() : item.options).map((option, index) => {
            const answer = permission ? permissionAnswer(option, item.approval) : null;
            return <Button
              key={option}
              variant={answer?.variant ?? (plan ? "default" : "outline")}
              className={cn("h-auto justify-start gap-3 py-2 text-left font-normal whitespace-normal", plan ? "justify-center gap-1.5 rounded-lg py-1.5 font-medium" : permission ? "min-w-20 justify-center rounded-lg py-1.5 text-center font-medium" : "w-full aria-pressed:bg-primary/15", answer?.className)}
              aria-pressed={chosen === option || undefined}
              onClick={() => pick(option)}
            >
              {plan ? (
                <IconPlayerPlay data-icon="inline-start" />
              ) : permission ? null : (
                <span className="w-3 shrink-0 text-xs text-muted-foreground" aria-hidden>
                  {index + 1}
                </span>
              )}
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-3"><span>{answer?.label ?? (plan && option === "Run it" ? "Approve and start" : option)}</span>
                {!plan && option === item.recommended && <span className="text-xs font-medium whitespace-nowrap text-teal-700 dark:text-teal-300">Recommended</span>}</span>
            </Button>;
          })}
          {plan && <Button variant="secondary" className="h-auto rounded-lg py-1.5" onClick={() => onAnswer(item.id, "Reject plan")}>Reject and stop</Button>}
          {/* It comes late, and last it moves no button. */}
          {permission && replies.seeWork && <div className="flex justify-end sm:ml-auto max-sm:col-span-2">{replies.seeWork}</div>}
        </div>
        {!permission && replies.inComposer !== item.id && (writing || text) && (
          <FreeAnswer
            focus={writing}
            text={text}
            setText={next => replies.update(item.id, next)}
            placeholder={plan ? "What to change" : "Your answer"}
            button={plan ? "Change" : "Answer"}
            onAnswer={(text) => onAnswer(item.id, typedAnswer(item, text))}
          />
        )}
        <div className="-mt-1 -mb-1 -ml-2.5 flex flex-wrap gap-x-1 empty:hidden pointer-coarse:-mb-3">
          {!permission && replies.inComposer !== item.id && !writing && !text && <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => setWriting(true)}>{plan ? "Say what to change" : "Write an answer"}</Button>}
          {/* To finish the checks first is to decide later. */}
          {!(permission && replies.unfinished) && <Button variant="ghost" size="xs" className="text-muted-foreground" title="The question stays open (Esc)" onClick={() => setDeferred(true)}>{permission || plan ? "Decide later" : "Answer later"}</Button>}
          {/* A permission is refused instead. */}
          {!permission && !plan && onDismiss && <CloseQuestion onClick={() => onDismiss(item.id)} />}
        </div>
      </CardContent>}
    </Card>
  );
}

const SETTLE = 600;

// A fold reads as one quiet line with a chevron that turns when it opens.
const foldSummary =
  "flex w-fit max-w-full cursor-pointer list-none items-center gap-1 rounded-lg -ml-1.5 px-1.5 py-0.5 text-xs text-muted-foreground transition-colors select-none hover:bg-muted hover:text-foreground [&::-webkit-details-marker]:hidden";
const foldBody = "mt-1 mb-2 ml-3 flex flex-col gap-1.5 border-l pl-3";

function Chevron() {
  return <IconChevronRight className="size-3 shrink-0 transition-transform [[open]>summary>&]:rotate-90" aria-hidden />;
}

const kindClass = "shrink-0 text-muted-foreground first-letter:uppercase";

function FreeAnswer({ focus, text, setText, onAnswer, placeholder, button }: {
  focus: boolean;
  text: string;
  setText(text: string): void;
  onAnswer(text: string): void;
  placeholder: string;
  button: string;
}) {
  const send = () => {
    if (text.trim()) onAnswer(text.trim());
  };
  const field = useRef<HTMLInputElement>(null);
  // Under the finger the field could open behind the composer, so it comes to the middle.
  useLayoutEffect(() => {
    if (!focus) return;
    field.current?.focus({ preventScroll: true });
    field.current?.scrollIntoView?.({ block: "center" });
  }, [focus]);
  return (
    <form
      className="flex gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <Input ref={field} className="pointer-coarse:h-10" aria-label="Your answer" value={text} onChange={(event) => setText(event.target.value)} placeholder={placeholder} />
      <Button type="submit" size="sm" variant={text.trim() ? "default" : "outline"} disabled={!text.trim()}>
        {button}
      </Button>
    </form>
  );
}

/** Harness's own rules are written to the agent. For the user, what happened comes first and the rule after it. */
function Refused({ subject, reason }: { subject: string; reason: string }) {
  const early = /^This run has not begun/.test(reason);
  return <>
    <strong className="font-medium">{early ? "Too early" : "Not allowed"}</strong> {subject}
    {early ? <details className="mt-1 text-xs text-muted-foreground"><summary className="w-fit cursor-pointer">The agent had to read its instructions first. Nothing was changed.</summary><p className="mt-1">{reason}</p></details>
      : <p className="mt-1 text-xs opacity-80">{reason}</p>}
  </>;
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
  const feedback = useContext(FeedbackContext);
  const swipe = useSwipe();
  if (feedback?.redundant.has(item) && item.type !== 'harnessTool') return null;
  switch (item.type) {
    case "aside":
      return (
        <div className="flex flex-col gap-3 text-[0.9375rem]" data-thread-entry="result" data-thread-at={item.at}>
          <div className="max-w-[80%] self-end rounded-2xl rounded-br-md bg-primary/15 px-4 py-2.5 whitespace-pre-wrap wrap-anywhere">{item.question}</div>
          {item.answer === null ? <span role="status" className="text-sm text-muted-foreground">Reading…</span>
            : <Markdown text={item.answer || "No answer returned."} />}
        </div>
      );
    case "user": {
      if (feedback?.nested.has(item.at)) return null;
      if (isNews(item.text)) return <NewsItem text={item.text} at={item.at} />;
      const asked = fromChat(item.text);
      if (asked !== null) return <ChatMessage text={asked} at={item.at} />;
      const { text, reply, assignment } = feedback ? unpack(item.text) : { text: item.text, reply: null };
      const instruction = editorInstruction(text);
      const bubble = text && (
        <div className="rounded-2xl rounded-br-md bg-primary/15 px-4 py-2.5 text-[0.9375rem] leading-relaxed whitespace-pre-wrap wrap-anywhere">
          {instruction ? <>{instruction}<details className="mt-1 text-xs text-muted-foreground">
            <summary className="cursor-pointer">Draft and instructions sent to the agent</summary>{text}
          </details></> : <SkillText text={text} />}
        </div>
      );
      // Spec 68: what the user attached sits above their bubble, on the same side.
      return (
        <><Tappable {...swipe(text, item.at)} className="group/message -mb-3 pointer-coarse:mb-1 pointer-coarse:data-tapped:-mb-3 flex max-w-[80%] flex-col items-end gap-1.5 self-end" data-kind="user" data-thread-entry="user">
          {item.attachments.length > 0 && (
            <MediaGroups groups={[{ folder: null, files: item.attachments, total: item.attachments.filter((file) => file.kind !== "file").length }]} compact />
          )}
          {reply && <blockquote className="max-w-full truncate border-l-2 border-teal-600/50 pl-2 text-xs text-muted-foreground">{reply.quote}</blockquote>}
          {bubble}
          <Receipt at={item.at} />
          {item.steered && <span className="text-xs text-muted-foreground">Added during the turn</span>}
          <MessageTools author="user" text={text} at={item.at} className="-mt-1" onEdit={onEdit && text ? () => onEdit(text) : undefined} />
        </Tappable>{assignment && <Roster id={assignment} />}</>
      );
    }
    case "render":
      return <div className="min-w-0 max-w-3xl" data-thread-entry="result" data-thread-at={item.at}><RenderFrame key={item.id} id={item.id} title={item.title} height={item.height} /></div>;
    case "agent":
      return (
        <Tappable {...swipe(item.text, item.at)} className="group/message flex max-w-3xl flex-col gap-3 text-[0.9375rem]" data-kind="agent" data-thread-entry="result" data-thread-at={item.at}>
          {item.text && <PicturesContext value={item.media.flatMap(({ files }) => files)}><Markdown text={item.text} /></PicturesContext>}
          <MediaGroups groups={withoutDrawn(item.text, item.media)} />
          <ReplyChanges diffs={item.diffs} />
          {item.text && <MessageTools author="agent" text={item.text} at={item.at} className="-mt-2 -ml-1.5" />}
        </Tappable>
      );
    case "thought":
      return <ReasoningText text={item.text} />;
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
          <summary className={cn(foldSummary, "ml-0 px-0 hover:bg-transparent")}>
            <Chevron />
            <span className="truncate">
              {item.tool.charAt(0).toUpperCase() + item.tool.slice(1).replaceAll("_", " ")} <span className="font-mono">{argumentsLine(item.arguments)}</span>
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
            <span className="truncate first-letter:uppercase" title={item.summary}>{item.summary}</span>
          </summary>
          <div className={foldBody}>
            <ActivityItems items={item.steps} render={(step, index) => (
              <Item key={index} item={step} onAnswer={onAnswer} onDismiss={onDismiss} onUndo={onUndo} />
            )} />
          </div>
        </details>
      );
    case "turn":
      return (
        <details className="group pointer-coarse:mt-1.5" data-kind="turn" open={hasOpenQuestion(item.items) || undefined}>
          <summary className={foldSummary}>
            <Chevron />
            <span className="truncate first-letter:uppercase" title={item.summary}>{item.summary}</span>
            {/* Spec 70: how long the turn ran. What it spent is in the tooltip. */}
            {item.seconds !== null && (
              <span className="shrink-0 whitespace-pre text-muted-foreground" title={`${item.inputTokens} tokens in, ${item.outputTokens} out`}>
                {"· "}{item.seconds < 60 ? `${item.seconds} s` : `${Math.round(item.seconds / 60)} min`}
              </span>
            )}
          </summary>
          <div className={cn(foldBody, "gap-2 [&_[data-kind=agent]]:text-sm [&_[role=note]]:rounded-xl [&_[role=note]]:px-3 [&_[role=note]]:py-1.5 [&_[role=note]]:text-xs")}>
            <ActivityItems items={item.items} render={(inner, index) => (
              <Item key={index} item={inner} onAnswer={onAnswer} onDismiss={onDismiss} onUndo={onUndo} />
            )} />
          </div>
        </details>
      );
    case "gate":
      if (item.decision === "allowed") return null;
      return (
        <div
          className="rounded-2xl border bg-foreground/[0.03] px-4 py-3 text-sm"
          role="note"
          aria-label={`Gate ${item.decision}`} data-thread-entry="decision"
        >
          {item.decision === "refused" ? <Refused subject={item.subject} reason={item.reason} /> : <>
            <strong className="font-medium">Asked you</strong> {item.subject}
            <p className="mt-1 text-xs opacity-80">{item.reason}</p>
          </>}
        </div>
      );
    // Spec 72: Agent OS's own bookkeeping is not the thread's news.
    case "stage":
      return null;
    case "agentChanged":
      return (
        <div className="self-center text-center text-xs text-muted-foreground">
          {providerName(item.to)} takes over from {providerName(item.from)}
        </div>
      );
    case "runEnded":
      return null;
    case "card":
      return <Question item={item} onAnswer={onAnswer} onDismiss={onDismiss} />;
    case "compacted":
      return (
        <div className="self-center text-center text-xs text-muted-foreground">
          {item.auto ? "Context was full" : "Compacted"} · {providerName(item.provider)} goes on in a fresh session
        </div>
      );
    case "turnEnded":
      return item.stopReason === "end_turn" ? null : (
        <div className="self-center text-center text-xs text-muted-foreground">Turn {item.stopReason}</div>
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
      // A command by its name says more as a sentence than as a setting.
      const checked = change.after !== null && /^checks\.commands\.(.+)$/.exec(change.key)?.[1];
      return (
        <div className="flex items-baseline gap-2 text-xs text-muted-foreground" role="note" data-thread-entry="decision" aria-label={`Setting ${change.key} changed`}>
          <span className="min-w-0 flex-1 wrap-anywhere">
              {change.undoes === null && checked ? (
                <>From now on the agent checks {checked} with <code className="font-mono text-foreground" title={change.reason ?? undefined}>{settingValue(change.after)}</code></>
              ) : change.undoes === null ? (
                <>
                  The agent set <span className="text-foreground" title={change.key}>{settingLabel(change.key)}</span> to{" "}
                  <span className="text-foreground" title={[change.before !== null && `Before: ${settingValue(change.before)}`, change.reason].filter(Boolean).join("\n")}>{settingValue(change.after)}</span>
                </>
              ) : (
                <>
                  <span className="text-foreground" title={change.key}>{settingLabel(change.key)}</span> is {settingValue(change.after)} again
                </>
              )}
            </span>
            {change.undoes === null && undoneBy === null && onUndo ? (
              <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => onUndo(change.id)}>
                Undo
              </Button>
            ) : null}
            {undoneBy !== null ? <span className="text-muted-foreground">undone</span> : null}
        </div>
      );
    }
  }
}
