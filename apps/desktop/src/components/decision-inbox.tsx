import { cn, message } from "@/lib/utils";
import { useState } from "react";

import type { PendingDecision } from "../contracts/PendingDecision";
import type { ThreadRow } from "../contracts/ThreadRow";
import { ApprovalDetails, permissionAnswer } from "@/pages/ApprovalDetails";
import { projectPath } from "@/lib/project";
import { Button } from "./ui/button";

interface Props {
  rows: ThreadRow[];
  onOpen(id: string): void;
  onAnswer(thread: string, card: string, answer: string): Promise<void>;
}

/** `permissions` also takes the answer to a permission here, since all of it is shown. A plan is read in its thread. */
export function Decision({ meta, card, permissions, onOpen, onAnswer, onSkip }: Omit<Props, "rows"> & { /** Closes the question without an answer. */ onSkip?(thread: string, card: string): Promise<void>; meta: ThreadRow["meta"]; card: PendingDecision; permissions?: boolean }) {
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
    <fieldset disabled={sending} aria-label={meta.title} className="min-w-0 border-t py-4 text-sm last:pb-0">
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
          {!card.approval && (!writing || onSkip) && <div className="mt-1 -mb-1 -ml-2.5 flex gap-1 pointer-coarse:-mb-3">
            {!writing && <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => setWriting(true)}>Write your own answer</Button>}
            {onSkip && <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => void act(onSkip(meta.id, card.id))}>Skip question</Button>}
          </div>}
          {error && <p role="alert" className="mt-2 break-words text-destructive">{error}</p>}
        </>
      )}
    </fieldset>
  );
}

export function DecisionInbox({ rows, onOpen, onAnswer }: Props) {
  const pending = rows.filter(row => row.decisions?.length);
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4 sm:p-6">
      {!pending.length && <p className="py-6 text-sm text-muted-foreground">No questions for you right now</p>}
      {pending.map(row => (
        <div key={row.meta.id} className="rounded-2xl border bg-card p-4 shadow-xs sm:p-5">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-1 text-xs text-muted-foreground">
            <button type="button" className="text-left text-sm font-medium wrap-anywhere text-teal-800 hover:underline dark:text-teal-300" onClick={() => onOpen(row.meta.id)}>
              {row.meta.title}
            </button>
            <span className="break-all">{projectPath(row) ?? "No folder"} · {row.meta.provider}</span>
          </div>
          {row.decisions?.map(card => (
            <Decision key={card.id} meta={row.meta} card={card} onOpen={onOpen} onAnswer={onAnswer} />
          ))}
        </div>
      ))}
    </div>
  );
}
