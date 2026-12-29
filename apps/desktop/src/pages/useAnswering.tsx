import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type { ThreadView } from "../contracts/ThreadView";
import { isPermission, useReplies } from "./ThreadItems";
import { type ReviewControls, SeeWork, Unfinished, unfinished } from "./ThreadReview";
import type { UsageSource } from "./ProviderUsage";
import { typedAnswer, waitingCards } from "./waiting";

/** The open question that the message field answers. With several open, several on one card, or a permission, each card answers for itself. */
export function useAnswering(view: ThreadView, draft: string) {
  const replies = useReplies(view.meta.id);
  const open = useMemo(() => waitingCards(view).filter(({ worker }) => !worker).map(({ card }) => card), [view]);
  const only = open.length === 1 && !open[0]!.set && !isPermission(open[0]!) && !replies.later(open[0]!.id) ? open[0]! : null;
  // What was being written when the question came is still for the agent.
  const [seen, setSeen] = useState<string | null>(null);
  const [aside, setAside] = useState<string | null>(null);
  if ((only?.id ?? null) !== seen) {
    setSeen(only?.id ?? null);
    setAside(only && draft.trim() ? only.id : null);
  }
  const card = only && only.id !== aside ? only : null;
  const hint = !open.length ? !view.turnRunning ? view.meta.member?.chat ? "Write to the project’s agent" : "Write a message" : view.followUp === "steer" ? "Add to what it is doing" : "Add a message; it goes when this turn ends"
    : !card ? "Or write to the agent" : card.steps.length ? "Or say what to change" : card.options.length ? "Or write your own answer" : "Write your answer";
  return {
    replies, card, hint,
    waits: open.length > 0,
    allowing: open.some(isPermission),
    answer: (text: string) => card && typedAnswer(card, text),
    /** Who gets what is in the field, once there is something in it. */
    note: only && draft.trim() ? (
      <div className="flex items-center gap-2 px-3 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1">{card ? card.steps.length ? "Changes the plan" : "Answers the question" : "A message to the agent"}</span>
        <Button variant="ghost" size="xs" className="h-5 px-1.5 pointer-coarse:h-10" onClick={() => setAside(card ? only.id : null)}>{card ? "Send as a message instead" : "Use as the answer"}</Button>
      </div>
    ) : null,
  };
}

/** What the cards in the thread know about the field under them, and about what is not done. */
export function useCardContext({ replies, card, allowing }: ReturnType<typeof useAnswering>, view: ThreadView, review: ReviewControls | null, usage: UsageSource | undefined, showWorker: (worker: string) => void) {
  const id = card?.id;
  const latest = useRef(showWorker);
  useEffect(() => { latest.current = showWorker; });
  return useMemo(() => ({ ...replies, inComposer: id, usage, unfinished: allowing && unfinished(view, review) && <Unfinished view={view} review={review} showWorker={(worker) => latest.current(worker)} />,
    seeWork: allowing && review && <SeeWork review={review} />,
  }), [replies, id, allowing, view, review, usage]);
}
