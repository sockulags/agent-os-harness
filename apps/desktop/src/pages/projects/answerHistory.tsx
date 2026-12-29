import { type ReactNode, useEffect, useMemo, useState } from "react";
import type { Api } from "@/api";
import type { ProjectAnswer } from "@/contracts/ProjectAnswer";
import type { ThreadItem } from "@/contracts/ThreadItem";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { pressed } from "../ApprovalDetails";
import { read, write } from "../localDraft";
import { cardTitle } from "../waiting";
import { AnsweredSet } from "@/components/question-set";
import { splitAnswers } from "@/lib/questionSet";
import { newsThreads } from "./news";
import type { Answer } from "./ProjectQuestions";

export interface AnswerSource {
  project: string;
  members: ThreadRow[];
  load?: Api["projectAnswers"];
  answer: Answer;
}

type Notice = { thread: string; at: string; index: number };
const key = (thread: string, id: string) => JSON.stringify([thread, id]);

// News may group several questions. Keep each one with the chat's reply to that
// notice, stopping at the next user message even when the user answered much later.
function notices(items: ThreadItem[]) {
  const found: Notice[] = [];
  let current: Notice[] = [];
  items.forEach((item, index) => {
    if (item.type === "user") {
      current = newsThreads(item.text).filter(row => row.state === "waits for you")
        .map(row => ({ thread: row.id, at: item.at, index }));
      found.push(...current);
    } else if (item.type === "agent" && current.length) {
      for (const notice of current) notice.index = index;
      current = [];
    }
  });
  return found;
}

// A card can be answered before the chat receives news. Keep only its identity
// and position locally. The question and answer always reload from its owner.
type Position = { thread: string; id: string; at: string };
function positions(storage: string): Position[] {
  try {
    const saved = JSON.parse(read(storage) || "[]");
    return saved.filter((p: Position) => typeof p?.thread === "string" && typeof p.id === "string" && typeof p.at === "string");
  } catch { return []; }
}

function preceding(items: ThreadItem[], at?: string) {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item && (item.type === "user" || item.type === "agent") && (!at || item.at <= at)) return { index: i, at: item.at };
  }
}

function Answered({ card }: { card: ProjectAnswer }) {
  const { answer, approval } = card;
  const words = answer === "Run it" ? "You approved the plan" : answer === "Reject plan" ? "You rejected the plan" : `You answered: ${pressed(answer, approval)}`;
  return (
    <div role="group" aria-label="Answered question" className="flex max-w-3xl flex-col gap-1 rounded-2xl bg-muted/50 px-4 py-2.5 text-sm wrap-anywhere">
      {card.set && splitAnswers(card.set, answer) ? <AnsweredSet set={card.set} answer={answer} /> : <>
        <p className="text-muted-foreground">{cardTitle({ ...card, approval })}</p>
        <p>{words}</p>
      </>}
    </div>
  );
}

export function useAnswerHistory(source: AnswerSource | undefined, items: ThreadItem[]) {
  const { load, project } = source ?? {};
  const storage = `project-answer-positions:${project}`;
  const [recent, setRecent] = useState<ProjectAnswer[]>([]);
  const [saved, setSaved] = useState<ProjectAnswer[]>([]);
  const known = useMemo(() => project ? notices(items) : [], [items, project]);
  const restored = useMemo(() => project ? positions(storage) : [], [project, storage]);
  const placed = [...restored, ...recent.map(({ thread, id, askedAt }) => ({ thread, id, at: askedAt }))];
  const wanted = new Set([...known, ...placed].map(n => n.thread));
  const members = source?.members.filter(row => wanted.has(row.meta.id)) ?? [];
  const ids = JSON.stringify(members.map(row => row.meta.id).sort());
  const pending = new Set(members.flatMap(row => row.decisions?.map(c => key(row.meta.id, c.id)) ?? []));
  const open = JSON.stringify([...pending].sort());

  useEffect(() => {
    if (!load || !project || ids === "[]") return;
    let current = true;
    load(project, JSON.parse(ids)).then(cards => { if (current) setSaved(cards); }, () => {});
    return () => { current = false; };
  }, [load, project, ids, open]);

  const reply: Answer = async (thread, id, answer) => {
    if (!source) return;
    const card = source.members.find(row => row.meta.id === thread)?.decisions?.find(c => c.id === id);
    await source.answer(thread, id, answer);
    if (!card) return;
    const at = card.askedAt ?? preceding(items)?.at ?? "";
    const rest = positions(storage).filter(p => p.thread !== thread || p.id !== id);
    write(storage, JSON.stringify([...rest, { thread, id, at }]));
    setRecent(previous => [...previous, { ...card, thread, answer, askedAt: at, answeredAt: new Date().toISOString(), steps: card.steps ?? [] }]);
  };

  const after = new Map<number, ReactNode[]>();
  const unique = new Map((load ? saved : recent).map(card => [key(card.thread, card.id), card]));
  for (const [identity, card] of unique) {
    if (pending.has(identity) || !members.some(row => row.meta.id === card.thread)) continue;
    const news = known.find(n => n.thread === card.thread && n.at >= card.askedAt && n.at <= card.answeredAt);
    const position = placed.find(p => p.thread === card.thread && p.id === card.id);
    const index = news?.index ?? (position && preceding(items, position.at)?.index);
    if (index === undefined) continue;
    const group = after.get(index) ?? [];
    group.push(<Answered key={identity} card={card} />);
    after.set(index, group);
  }

  const insert = (rows: ReactNode[], first: number) => after.size
    ? rows.flatMap((row, i) => [row, ...after.get(first + i) ?? []]) : rows;
  return { insert, reply };
}
