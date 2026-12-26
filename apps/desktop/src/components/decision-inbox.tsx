import { cn, message } from "@/lib/utils";
import { useState } from "react";

import type { PendingDecision } from "../contracts/PendingDecision";
import type { ThreadRow } from "../contracts/ThreadRow";
import { ApprovalDetails, permissionAnswer } from "@/pages/ApprovalDetails";
import { Button } from "./ui/button";

interface Props {
  onOpen(id: string): void;
  onAnswer(thread: string, card: string, answer: string): Promise<void>;
}

/** Says what it does before it is pressed: the agent gets no answer and leaves what depends on it. */
export function CloseQuestion({ onClick }: { onClick(): void }) {
  return <Button variant="ghost" size="xs" className="text-muted-foreground" title="The agent gets no answer and leaves the work that depends on it" onClick={onClick}>Close without answering</Button>;
}

/** `permissions` also takes the answer to a permission here, since all of it is shown. A plan is read in its thread. */
export function Decision({ meta, card, permissions, onOpen, onAnswer, onSkip }: Props & { /** Closes the question without an answer. */ onSkip?(thread: string, card: string): Promise<void>; meta: ThreadRow["meta"]; card: PendingDecision; permissions?: boolean }) {
  const elsewhere = card.reviewInThread && !(permissions && card.approval);
  const [draft, setDraft] = useState("");
  // The options come first, so the field waits until it is asked for.
  const [writing, setWriting] = useState(card.options.length === 0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  async function send(answer: string) {
    if (sending || !answer || elsewhere) return;
    await act(onAnswer(meta.id, card.id, answer));
  }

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

  return (
    <fieldset disabled={sending} aria-label={meta.title} tabIndex={-1} className="min-w-0 border-t py-4 text-sm outline-none last:pb-0" onKeyDown={(event) => {
      // The numbers before the options pick them, but never give leave.
      const option = !card.approval && !(event.target instanceof HTMLInputElement) && !event.ctrlKey && !event.metaKey && !event.altKey && card.options[Number(event.key) - 1];
      if (option) void send(option);
    }}>
      {card.approval
        ? <div className="mb-4"><ApprovalDetails approval={card.approval} /></div>
        : <p className="mb-3 whitespace-pre-wrap wrap-anywhere text-[0.9375rem] font-medium">{card.question}</p>}
      {elsewhere ? (
        <Button size="sm" variant="outline" onClick={() => onOpen(meta.id)}>Review in thread</Button>
      ) : (
        <>
          <div className={cn("flex gap-2", card.approval ? "flex-wrap" : "flex-col")}>
            {card.options.map((option, index) => {
              const answer = card.approval && permissionAnswer(option, card.approval);
              return <Button key={option} variant={answer?.variant ?? "outline"} className={cn("h-auto whitespace-normal wrap-anywhere", answer?.className, card.approval ? "min-w-20 rounded-lg py-1.5" : "w-full justify-start gap-3 py-2 text-left font-normal")} onClick={() => void send(option)}>
                {!card.approval && <span className="w-3 shrink-0 text-xs text-muted-foreground" aria-hidden>{index + 1}</span>}
                <span className="flex min-w-0 flex-wrap items-baseline gap-x-3"><span>{answer?.label ?? option}</span>
                  {option === card.recommended && <span className="text-xs font-medium whitespace-nowrap text-teal-700 dark:text-teal-300">Recommended</span>}</span>
              </Button>;
            })}
          </div>
          {card.recommended && !card.options.includes(card.recommended) && (
            <p className="break-words text-xs font-medium text-teal-700 dark:text-teal-300">Recommended · {card.recommended}</p>
          )}
          {!card.approval && writing && <form className="mt-2 flex items-center gap-2" onSubmit={event => { event.preventDefault(); void send(draft.trim()); }}>
            <input autoFocus={card.options.length > 0} aria-label="Your answer" placeholder="Your answer" value={draft} onChange={event => setDraft(event.target.value)} className="h-8 min-w-0 flex-1 rounded-2xl bg-input/50 px-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/30 pointer-coarse:h-10" />
            <Button type="submit" variant="outline" className="pointer-coarse:h-10" disabled={!draft.trim() || sending}>{sending ? "Sending…" : "Answer"}</Button>
          </form>}
          {!card.approval && (!writing || onSkip) && <div className="mt-1 -mb-1 -ml-2.5 flex flex-wrap gap-x-1 pointer-coarse:-mb-3">
            {!writing && <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => setWriting(true)}>Write your own answer</Button>}
            {onSkip && <CloseQuestion onClick={() => void act(onSkip(meta.id, card.id))} />}
          </div>}
          {error && <p role="alert" className="mt-2 break-words text-destructive">{error}</p>}
        </>
      )}
    </fieldset>
  );
}
