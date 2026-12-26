import { useEffect, useRef, useState } from "react";

import type { ThreadRow } from "@/contracts/ThreadRow";
import { type Answer, ProjectQuestions } from "@/pages/projects/ProjectQuestions";
import { Button } from "./ui/button";

/** Every open question, one at a time. An answered one leaves the list, so the next takes its place. */
export function OneByOne({ rows, onOpen, onAnswer, onClose }: { rows: ThreadRow[]; onOpen(id: string): void; onAnswer: Answer; onClose(): void }) {
  /** Put off for this round, in the order it was done. */
  const [later, setLater] = useState<string[]>([]);
  const body = useRef<HTMLDivElement>(null);
  const cards = rows.flatMap((row) => (row.decisions ?? []).map((card) => ({ row, card, key: `${row.meta.id} ${card.id}` })));
  const left = cards.filter(({ key }) => !later.includes(key));
  const current = left[0];
  const shown = useRef(current?.key);
  useEffect(() => {
    if (shown.current === current?.key) return;
    shown.current = current?.key;
    // The button that was pressed is gone, and the keyboard goes on from the next question.
    body.current?.querySelector<HTMLElement>("fieldset")?.focus();
  });
  if (!current) return (
    <div className="flex flex-col items-start gap-4 py-4 text-sm">
      <p>{cards.length ? `${cards.length === 1 ? "1 question waits" : `${cards.length} questions wait`} until you come back to ${cards.length === 1 ? "it" : "them"}.` : "Nothing waits for you."}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={onClose}>Close</Button>
        {cards.length > 0 && <Button size="sm" variant="ghost" onClick={() => setLater([])}>Go through {cards.length === 1 ? "it" : "them"} now</Button>}
      </div>
    </div>
  );
  const back = later.filter((key) => cards.some((card) => card.key === key));
  return (
    <div ref={body} className="flex flex-col gap-3">
      <ProjectQuestions key={current.key} rows={[{ ...current.row, decisions: [current.card] }]} onOpen={onOpen} onAnswer={onAnswer} />
      <div className="flex min-h-7 items-center gap-2 pointer-coarse:min-h-10">
        <span className="mr-auto text-xs text-muted-foreground" role="status">{left.length === 1 ? "The last one" : `${left.length - 1} more after this`}</span>
        {back.length > 0 && <Button size="sm" variant="ghost" onClick={() => setLater(back.slice(0, -1))}>Back</Button>}
        <Button size="sm" variant="outline" onClick={() => setLater([...back, current.key])}>Decide later</Button>
      </div>
    </div>
  );
}
