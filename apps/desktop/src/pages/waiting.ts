import { approvalTitle } from "./ApprovalDetails";
import type { ThreadItem } from "../contracts/ThreadItem";
import type { ThreadView } from "../contracts/ThreadView";

export type Card = Extract<ThreadItem, { type: "card" }>;
/** An open question: the row of the history it is under, or the worker that asks. */
export type Waiting = { card: Card; index: number; worker?: string };

/** What a question is called where the card itself is not shown. */
export const cardTitle = ({ approval, steps, question }: Pick<Card, "approval" | "steps" | "question">) =>
  approval ? approvalTitle(approval) : steps.length ? `Approve the plan: ${question.charAt(0).toLowerCase()}${question.slice(1)}` : question;

function open(item: ThreadItem): Card[] {
  if (item.type === "card") return item.answer === null ? [item] : [];
  if (item.type === "turn") return item.items.flatMap(open);
  if (item.type === "activity") return item.steps.flatMap(open);
  return [];
}

export function waitingCards(view: Pick<ThreadView, "items" | "workers">): Waiting[] {
  return [
    ...view.items.flatMap((item, index) => open(item).map((card) => ({ card, index }))),
    ...view.workers.flatMap((worker) => (worker.previousAttempt ? [] : worker.items.flatMap(open)
      .map((card) => ({ card, index: -1, worker: worker.id })))),
  ];
}

/** The words sent for a typed answer. On a plan they always ask for a change, also when they read like one of its buttons. */
export const typedAnswer = (card: { steps: string[] }, text: string) =>
  card.steps.length > 0 && ["Run it", "Reject plan"].includes(text) ? `Change: ${text}` : text;
