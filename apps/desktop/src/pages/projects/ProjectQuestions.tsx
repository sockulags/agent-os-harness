import { Decision } from "@/components/decision-inbox";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { RAISED } from "@/lib/glass";
import { cn } from "@/lib/utils";

export type Answer = (thread: string, card: string, answer: string) => Promise<void>;

/** What the project's threads ask the user, answered without leaving the chat. */
export function ProjectQuestions({ rows, onOpen, onAnswer }: { rows: ThreadRow[]; onOpen(id: string): void; onAnswer: Answer }) {
  return rows.filter((row) => row.decisions?.length).map((row) => (
    <section key={row.meta.id} aria-label={`Question from ${row.meta.title}`} className={cn("max-w-3xl rounded-2xl px-4 pt-3 pb-4 [&>fieldset:first-of-type]:border-t-0 [&>fieldset:first-of-type]:pt-1 ring-1 ring-amber-500/50 dark:ring-amber-400/40", RAISED)}>
      <button type="button" className="min-h-8 pointer-coarse:min-h-10 max-w-full text-left text-xs wrap-anywhere text-muted-foreground hover:text-foreground" onClick={() => onOpen(row.meta.id)}>
        {row.meta.title}
      </button>
      {row.decisions?.map((card) => <Decision key={card.id} meta={row.meta} card={card} permissions onOpen={onOpen} onAnswer={onAnswer} />)}
    </section>
  ));
}
