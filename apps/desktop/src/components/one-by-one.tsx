import { useEffect, useRef, useState } from "react";

import type { ThreadRow } from "@/contracts/ThreadRow";
import { putOff, usePutOff } from "@/lib/later";
import { type Answer, ProjectQuestions } from "@/pages/projects/ProjectQuestions";
import { Button } from "./ui/button";

/** A second tap meant for the last question must not answer the next one. */
const SETTLE = 400;

interface Props {
  rows: ThreadRow[];
  onOpen(id: string): void;
  onAnswer: Answer;
  onSkip?: (thread: string, card: string) => Promise<void>;
  onClose(): void;
}

/** Every open question, one at a time. An answered one leaves the list, so the next takes its place. */
export function OneByOne({ rows, onOpen, onAnswer, onSkip, onClose }: Props) {
  /** Put off for this round, in the order it was done. */
  const [later, setLater] = useState<string[]>([]);
  // Those put off before are not asked again here.
  const isPutOff = usePutOff();
  const [old] = useState(() => new Set(rows.flatMap((row) => (row.decisions ?? []).filter(({ id }) => isPutOff(row.meta.id, id)).map(({ id }) => `${row.meta.id} ${id}`))));
  const again = (keys: string[]) => {
    for (const { row, card, key } of cards) if (keys.includes(key)) putOff(row.meta.id, card.id, false);
  };
  const [said, setSaid] = useState("");
  const body = useRef<HTMLDivElement>(null);
  const cards = rows.flatMap((row) => (row.decisions ?? []).map((card) => ({ row, card, key: `${row.meta.id} ${card.id}` }))).filter(({ key }) => !old.has(key));
  const left = cards.filter(({ key }) => !later.includes(key));
  const current = left[0];
  const shown = useRef({ key: current?.key, at: -SETTLE });
  useEffect(() => {
    if (shown.current.key === current?.key) return;
    shown.current = { key: current?.key, at: performance.now() };
    // The button that was pressed is gone, and the keyboard goes on from the next question.
    body.current?.querySelector<HTMLElement>("fieldset")?.focus();
  });
  const back = later.filter((key) => cards.some((card) => card.key === key));
  if (!current) return (
    <div className="flex flex-col items-start gap-4 pt-1 text-sm">
      <p role="status">{said && `${said} `}{back.length === 0 ? "Nothing more waits for you." : back.length === 1 ? "The one you put off still waits." : `The ${back.length} you put off still wait.`}</p>
      <div className="flex gap-2 empty:hidden">
        {back.length > 0 && <Button size="sm" variant="outline" onClick={() => { setSaid(""); again(back); setLater([]); }}>{back.length === 1 ? "Answer it now" : "Answer them now"}</Button>}
      </div>
    </div>
  );
  return (
    <div ref={body} className="flex flex-col gap-3" onClickCapture={(event) => {
      if (performance.now() - shown.current.at < SETTLE && event.detail > 0) event.stopPropagation();
    }}>
      <ProjectQuestions key={current.key} rows={[{ ...current.row, decisions: [current.card] }]} onOpen={onOpen} onSkip={onSkip}
        onAnswer={async (thread, card, answer) => {
          await onAnswer(thread, card, answer);
          // With nothing left the window has done its work. The list beside it says what remains.
          if (left.length === 1) return onClose();
          setSaid(answer.length > 40 || answer === "Run it" || answer === "Reject plan" ? "Answered." : `Answered “${answer}”.`);
        }}
        onLater={() => {
          setSaid("");
          if (left.length === 1) onClose();
          else setLater([...back, current.key]);
        }} />
      <div className="flex min-h-7 items-center gap-2 pointer-coarse:min-h-10">
        <span className="mr-auto text-xs text-muted-foreground" role="status">{said && `${said} `}{left.length === 1 ? "This is the last one." : `${left.length - 1} more after this.`}</span>
        {back.length > 0 && <Button size="sm" variant="ghost" onClick={() => { setSaid(""); again(back.slice(-1)); setLater(back.slice(0, -1)); }}>Back</Button>}
      </div>
    </div>
  );
}
