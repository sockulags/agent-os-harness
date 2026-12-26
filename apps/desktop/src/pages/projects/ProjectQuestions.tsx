import { IconChevronRight } from "@tabler/icons-react";

import { Decision } from "@/components/decision-inbox";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { RAISED } from "@/lib/glass";
import { cn } from "@/lib/utils";

export type Answer = (thread: string, card: string, answer: string) => Promise<void>;

/** What the project's threads ask the user, answered without leaving the chat. */
export function ProjectQuestions({ rows, onOpen, onAnswer, onSkip, permissions = true }: { permissions?: boolean; onSkip?: (thread: string, card: string) => Promise<void>; rows: ThreadRow[]; onOpen(id: string): void; onAnswer: Answer }) {
  return rows.filter((row) => row.decisions?.length).map((row) => (
    <section key={row.meta.id} aria-label={`Question from ${row.meta.title}`} className={cn("max-w-3xl rounded-2xl px-4 pt-3 pb-4 [&>fieldset:first-of-type]:border-t-0 [&>fieldset:first-of-type]:pt-1 ring-1 ring-amber-600/80 dark:ring-amber-400/65", RAISED)}>
      <button type="button" title="Open the thread" className="flex min-h-8 w-full items-center gap-2 text-left text-xs text-muted-foreground hover:text-foreground pointer-coarse:min-h-10" onClick={() => onOpen(row.meta.id)}>
        <span className="min-w-0 flex-1 wrap-anywhere">{row.meta.title}</span>
        <span className="flex shrink-0 items-center gap-0.5">Open<IconChevronRight className="size-3.5" aria-hidden /></span>
      </button>
      {row.decisions?.map((card) => <Decision key={card.id} meta={row.meta} card={card} permissions={permissions} onOpen={onOpen} onAnswer={onAnswer} onSkip={onSkip} />)}
    </section>
  ));
}
