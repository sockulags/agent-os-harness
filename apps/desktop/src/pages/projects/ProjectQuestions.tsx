import { IconChevronRight } from "@tabler/icons-react";
import { useState } from "react";

import { Decision } from "@/components/decision-inbox";
import { Button } from "@/components/ui/button";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { RAISED } from "@/lib/glass";
import { cn } from "@/lib/utils";
import { cardTitle } from "../waiting";

export type Answer = (thread: string, card: string, answer: string) => Promise<void>;

interface Props {
  rows: ThreadRow[];
  onOpen(id: string): void;
  onAnswer: Answer;
  onSkip?: (thread: string, card: string) => Promise<void>;
  /** Where a question that is put off goes. Without it, it folds to one line. */
  onLater?(): void;
}

/** What the project's threads ask the user, answered without leaving the chat. */
export function ProjectQuestions({ rows, onOpen, onAnswer, onSkip, onLater }: Props) {
  const [later, setLater] = useState<ReadonlySet<string>>(new Set());
  const fold = (key: string, folded: boolean) => setLater((old) => {
    const next = new Set(old);
    next[folded ? "add" : "delete"](key);
    return next;
  });
  return rows.flatMap((row) => {
    const cards = (row.decisions ?? []).map((card) => ({ card, key: `${row.meta.id} ${card.id}` }));
    const open = cards.filter(({ key }) => !later.has(key));
    return [
      open.length > 0 && <section key={row.meta.id} aria-label={`Question from ${row.meta.title}`} className={cn("max-w-3xl rounded-2xl px-4 pt-3 pb-4 [&>fieldset:first-of-type]:border-t-0 [&>fieldset:first-of-type]:pt-1 ring-1 ring-amber-600/80 dark:ring-amber-400/65", RAISED)}>
        <button type="button" title="Open the thread" className="flex min-h-8 w-full items-center gap-2 text-left text-xs text-muted-foreground hover:text-foreground pointer-coarse:min-h-10" onClick={() => onOpen(row.meta.id)}>
          <span className="min-w-0 flex-1 wrap-anywhere">{row.meta.title}</span>
          <span className="flex shrink-0 items-center gap-0.5">Open<IconChevronRight className="size-3.5" aria-hidden /></span>
        </button>
        {open.map(({ card, key }) => <Decision key={card.id} meta={row.meta} card={card} onOpen={onOpen} onAnswer={onAnswer} onSkip={onSkip} onLater={onLater ?? (() => fold(key, true))} />)}
      </section>,
      ...cards.filter(({ key }) => later.has(key)).map(({ card, key }) => (
        <Button key={key} variant="outline" className="w-full max-w-3xl justify-start" onClick={() => fold(key, false)}>
          <span className="truncate"><span className="text-muted-foreground">For later · </span>{cardTitle({ ...card, approval: card.approval, steps: card.steps ?? [] })}</span>
          <span className="ml-auto">Show</span>
        </Button>
      )),
    ];
  });
}
