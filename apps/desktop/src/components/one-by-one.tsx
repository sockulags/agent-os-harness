import { useCallback, useEffect, useRef, useState } from "react";

import type { ThreadRow } from "@/contracts/ThreadRow";
import { putOff, usePutOff } from "@/lib/later";
import { message } from "@/lib/utils";
import { pressed } from "@/pages/ApprovalDetails";
import { type Answer, ProjectQuestions } from "@/pages/projects/ProjectQuestions";
import { Button } from "./ui/button";

/** A second tap meant for the last question must not answer the next one. */
const SETTLE = 400;

/** How long a pressed answer can be taken back. The agent gets it after that, or as soon as the next one is given. */
const HOLD = 5000;

interface Held { key: string; send(): Promise<void> }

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
  const [error, setError] = useState("");
  const [held, setHeld] = useState<Held | null>(null);
  /** Answered here, also while the list has not heard of it. */
  const [answered, setAnswered] = useState<string[]>([]);
  const waits = useRef<Held | null>(null);
  const release = useCallback(async () => {
    const answer = waits.current;
    waits.current = null;
    setHeld(null);
    try {
      await answer?.send();
      return true;
    } catch (failure) {
      setAnswered((all) => all.filter((key) => key !== answer?.key));
      setSaid("");
      setError(message(failure));
      return false;
    }
  }, []);
  // Closed, or the app quits: what was pressed still counts.
  useEffect(() => {
    const leave = () => void release();
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); leave(); };
  }, [release]);
  const body = useRef<HTMLDivElement>(null);
  const cards = rows.flatMap((row) => (row.decisions ?? []).map((card) => ({ row, card, key: `${row.meta.id} ${card.id}` }))).filter(({ key }) => !old.has(key) && !answered.includes(key));
  const left = cards.filter(({ key }) => !later.includes(key));
  const current = left[0];
  const ended = !current;
  useEffect(() => {
    if (!held) return;
    const timer = setTimeout(() => void release().then((sent) => { if (sent && ended) onClose(); }), HOLD);
    return () => clearTimeout(timer);
  }, [held, ended, release, onClose]);
  const undo = held && <Button size="sm" variant="outline" onClick={() => {
    waits.current = null;
    setHeld(null);
    setSaid("");
    setAnswered((all) => all.filter((key) => key !== held.key));
  }}>Undo</Button>;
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
      <p role="status">{said && `${said} `}{back.length === 0 ? held ? "That was the last one." : "No more questions." : back.length === 1 ? "The one you put off still waits." : `The ${back.length} you put off still wait.`}</p>
      <div className="flex gap-2 empty:hidden">
        {undo}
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
          setError("");
          const words = answer === "Run it" ? "Plan approved." : answer === "Reject plan" ? "Plan rejected." : answer.length > 40 ? "Answered." : `Answered “${pressed(answer, current.card.approval)}”.`;
          // A press can be a slip, so it can be taken back. What was written cannot be one.
          if (current.card.options.includes(answer) || answer === "Reject plan") {
            void release();
            waits.current = { key: current.key, send: () => onAnswer(thread, card, answer) };
            setHeld(waits.current);
            setAnswered((all) => [...all, current.key]);
          } else {
            await onAnswer(thread, card, answer);
            if (left.length === 1) return onClose();
          }
          setSaid(words);
        }}
        onLater={() => {
          setSaid("");
          if (left.length === 1) onClose();
          else setLater([...back, current.key]);
        }} />
      {error && <p role="alert" className="text-sm text-destructive wrap-anywhere">{error}</p>}
      <div className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-10">
        <span className="mr-auto text-xs text-muted-foreground" role="status">{said && `${said} `}{left.length === 1 ? "This is the last one." : `${left.length - 1} more after this.`}</span>
        {undo}
        {!held && back.length > 0 && <Button size="sm" variant="ghost" onClick={() => { setSaid(""); again(back.slice(-1)); setLater(back.slice(0, -1)); }}>Back</Button>}
      </div>
    </div>
  );
}
