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
export function Decision({ meta, card, permissions, onOpen, onAnswer }: Omit<Props, "rows"> & { meta: ThreadRow["meta"]; card: PendingDecision; permissions?: boolean }) {
  const elsewhere = card.reviewInThread && !(permissions && card.approval);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  async function send(answer: string) {
    if (sending || !answer || elsewhere) return;
    setSending(true);
    setError("");
    try {
      await onAnswer(meta.id, card.id, answer);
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
        : <p className="mb-3 whitespace-pre-wrap wrap-anywhere text-sm font-medium">{card.question}</p>}
      {elsewhere ? (
        <Button size="sm" variant="outline" onClick={() => onOpen(meta.id)}>Review in thread</Button>
      ) : (
        <>
          <div className={cn("flex gap-2", card.approval ? "flex-wrap" : "flex-col")}>
            {card.options.map((option, index) => {
              const answer = card.approval && permissionAnswer(option, card.approval);
              return <Button key={option} variant={answer?.variant ?? "outline"} className={cn("h-auto whitespace-normal wrap-anywhere", answer?.className, card.approval ? "min-w-20 rounded-lg py-1.5" : "w-full justify-start gap-3 py-2 text-left font-normal")} onClick={() => void send(option)}>
                {!card.approval && <span className="w-3 shrink-0 text-xs text-muted-foreground tabular-nums" aria-hidden>{index + 1}</span>}
                <span className={cn("min-w-0", !card.approval && "flex-1")}>{answer?.label ?? option}</span>
                {option === card.recommended && <span className="shrink-0 text-xs text-muted-foreground">Recommended</span>}
              </Button>;
            })}
          </div>
          {card.recommended && !card.options.includes(card.recommended) && (
            <p className="break-words text-xs text-muted-foreground">Recommended · {card.recommended}</p>
          )}
          {!card.approval && <form className="mt-2 flex items-center gap-2" onSubmit={event => { event.preventDefault(); void send(draft.trim()); }}>
            <input aria-label="Your answer" placeholder={card.options.length ? "Or write your own answer" : "Your answer"} value={draft} onChange={event => setDraft(event.target.value)} className="h-8 min-w-0 flex-1 rounded-2xl bg-input/50 px-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/30 pointer-coarse:h-10" />
            <Button type="submit" variant="outline" className="pointer-coarse:h-10" disabled={!draft.trim() || sending}>{sending ? "Sending…" : "Answer"}</Button>
          </form>}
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
