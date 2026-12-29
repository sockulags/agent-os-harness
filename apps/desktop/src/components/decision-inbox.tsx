import { cn, message } from "@/lib/utils";
import { type KeyboardEvent, useState } from "react";

import type { PendingDecision } from "../contracts/PendingDecision";
import type { ThreadRow } from "../contracts/ThreadRow";
import { ApprovalDetails, permissionAnswer } from "@/pages/ApprovalDetails";
import { PlanSteps } from "@/pages/PlanSteps";
import { typedAnswer } from "@/pages/waiting";
import { IconPlayerPlay } from "@tabler/icons-react";
import { QuestionSetForm } from "./question-set";
import { Button } from "./ui/button";

/** Says what it does before it is pressed: the agent gets no answer and leaves what depends on it. */
export function CloseQuestion({ onClick }: { onClick(): void }) {
  return <Button variant="ghost" size="xs" className="text-muted-foreground" title="The agent is told that you did not answer, and leaves the work that depends on it" onClick={onClick}>Go on without</Button>;
}

interface Props {
  meta: ThreadRow["meta"];
  card: PendingDecision;
  onOpen(id: string): void;
  onAnswer(thread: string, card: string, answer: string): Promise<void>;
  /** Closes the question without an answer. */
  onSkip?(thread: string, card: string): Promise<void>;
  /** Puts the question off. It stays open. */
  onLater(): void;
}

/** A thread's open question where the thread itself is not: the same card, with all that is asked, so that it can be answered here. */
export function Decision({ meta, card, onOpen, onAnswer, onSkip, onLater }: Props) {
  const { approval } = card;
  const steps = card.steps ?? [];
  const plan = steps.length > 0;
  const elsewhere = card.reviewInThread && !approval && !plan;
  const [draft, setDraft] = useState("");
  // What to change in a plan is seldom written, so that field waits until it is asked for.
  const [writing, setWriting] = useState(card.options.length === 0 || (!approval && !plan));
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const inline = approval || plan;

  async function act(work: Promise<void>) {
    setSending(true);
    setError("");
    try {
      await work;
    } catch (failure) {
      setError(message(failure));
    } finally {
      setSending(false);
    }
  }
  const send = (answer: string) => { if (!sending && answer && !elsewhere) void act(onAnswer(meta.id, card.id, answer)); };
  // The numbers before the options pick them, but never give leave.
  const onKey = (event: KeyboardEvent) => {
    if (inline || event.repeat || event.target instanceof HTMLInputElement || event.ctrlKey || event.metaKey || event.altKey) return;
    const option = card.options[Number(event.key) - 1];
    if (option) send(option);
  };

  const failed = error && <p role="alert" className="break-words text-destructive">{error}</p>;
  const frame = { disabled: sending, "aria-label": meta.title, tabIndex: -1, className: "flex min-w-0 flex-col gap-3 border-t py-4 text-sm outline-none last:pb-0" };
  if (card.set) return <fieldset {...frame}><QuestionSetForm card={card.id} set={card.set} onAnswer={send} onLater={onLater} />{failed}</fieldset>;

  return (
    <fieldset {...frame} onKeyDown={onKey}>
      {approval ? <ApprovalDetails approval={approval} />
        : <div className="flex flex-col gap-1">
          {plan && <p className="text-[0.9375rem] font-medium">Approve this plan?</p>}
          <p className={cn("whitespace-pre-wrap wrap-anywhere", plan ? "text-sm" : "text-[0.9375rem] font-medium")}>{card.question}</p>
        </div>}
      {plan && <PlanSteps steps={steps} />}
      {elsewhere ? (
        <Button size="sm" variant="outline" className="self-start" onClick={() => onOpen(meta.id)}>Review in thread</Button>
      ) : (
        <div className={cn("flex gap-2", approval ? "flex-wrap items-center max-sm:grid max-sm:grid-cols-2" : plan ? "flex-wrap items-center max-sm:flex-col max-sm:items-stretch" : "flex-col")}>
          {card.options.map((option, index) => {
            const answer = approval && permissionAnswer(option, approval);
            return <Button key={option} variant={answer?.variant ?? (plan ? "default" : "outline")} className={cn("h-auto whitespace-normal wrap-anywhere", answer?.className, inline ? "min-w-20 gap-1.5 rounded-lg py-1.5" : "w-full justify-start gap-3 py-2 text-left font-normal")} onClick={() => send(option)}>
              {plan && <IconPlayerPlay data-icon="inline-start" />}
              {!inline && <span className="w-3 shrink-0 text-xs text-muted-foreground" aria-hidden>{index + 1}</span>}
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-3"><span>{answer?.label ?? (plan && option === "Run it" ? "Approve and start" : option)}</span>
                {!inline && option === card.recommended && <span className="text-xs font-medium whitespace-nowrap text-teal-700 dark:text-teal-300">Recommended</span>}</span>
            </Button>;
          })}
          {plan && <Button variant="secondary" className="h-auto rounded-lg py-1.5" onClick={() => send("Reject plan")}>Reject and stop</Button>}
        </div>
      )}
      {!inline && card.recommended && !card.options.includes(card.recommended) && (
        <p className="break-words text-xs font-medium text-teal-700 dark:text-teal-300">Recommended · {card.recommended}</p>
      )}
      {!approval && !elsewhere && writing && <form className="flex items-center gap-2" onSubmit={event => { event.preventDefault(); if (draft.trim()) send(typedAnswer({ steps }, draft.trim())); }}>
        <input autoFocus={plan} aria-label="Your answer" placeholder={plan ? "What to change" : "Your answer"} value={draft} onChange={event => setDraft(event.target.value)} className="h-8 min-w-0 flex-1 rounded-2xl bg-input/50 px-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/30 pointer-coarse:h-10" />
        <Button type="submit" variant="outline" className="pointer-coarse:h-10" disabled={!draft.trim() || sending}>{sending ? "Sending…" : plan ? "Change" : "Answer"}</Button>
      </form>}
      <div className="-mt-1 -mb-1 -ml-2.5 flex flex-wrap gap-x-1 pointer-coarse:-mb-3">
        {!approval && !elsewhere && !writing && <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => setWriting(true)}>{plan ? "Say what to change" : "Write an answer"}</Button>}
        <Button variant="ghost" size="xs" className="text-muted-foreground" title="The question stays open" onClick={onLater}>{inline ? "Decide later" : "Answer later"}</Button>
        {!approval && !plan && onSkip && <CloseQuestion onClick={() => void act(onSkip(meta.id, card.id))} />}
      </div>
      {failed}
    </fieldset>
  );
}
