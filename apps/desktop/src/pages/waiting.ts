import type { ThreadItem } from "../contracts/ThreadItem";
import type { ThreadView } from "../contracts/ThreadView";

export type Card = Extract<ThreadItem, { type: "card" }>;
/** An open question: the row of the history it is under, or the worker that asks. */
export type Waiting = { card: Card; index: number; worker?: string };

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
