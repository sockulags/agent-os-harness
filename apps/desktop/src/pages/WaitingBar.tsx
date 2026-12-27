import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useState, type RefObject } from "react";
import { IconArrowRight } from "@tabler/icons-react";

import { Button } from "@/components/ui/button";
import type { ThreadView } from "../contracts/ThreadView";
import { cardTitle, waitingCards, type Waiting } from "./waiting";
import { reveal } from "./ThreadNavigation";

/** Only an ordinary question: a plan or a permission should be read, not answered in passing. */
function choices({ card }: Waiting): string[] {
  const permission = card.options.length === 2 && card.options[0] === "Allow" && card.options[1] === "Refuse";
  return card.steps.length || permission ? [] : card.options;
}

const find = (id: string) => [...document.querySelectorAll<HTMLElement>("[data-card]")].find((card) => card.dataset.card === id);

interface Props {
  view: ThreadView;
  /** The scrolling history. */
  viewport: RefObject<HTMLElement | null>;
  /** Draws the history back to this row, so a question far up exists to scroll to. */
  reach(index: number): void;
  /** Which rows are drawn. A question that is drawn again is a new element to watch. */
  drawn: string;
  /** Opens a worker's row in the work card. */
  showWorker(worker: string): void;
  onNavigate(): void;
  onAnswer(card: string, answer: string): void;
}

/** What waits for an answer, kept in sight over the composer while the question itself is not. */
export function WaitingBar({ view, viewport, reach, drawn: rows, showWorker, onNavigate, onAnswer }: Props) {
  const waiting = useMemo(() => waitingCards(view), [view]);
  const [next, setNext] = useState(0);
  // In sight at all, even if not enough of it to answer. Missing until the browser has said; before that the bar would only flash.
  const [glimpsed, setGlimpsed] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const ids = waiting.map(({ card }) => card.id).join("\n");
  useEffect(() => {
    if (!ids) return;
    if (typeof IntersectionObserver === "undefined") {
      setGlimpsed(new Map(ids.split("\n").map((id) => [id, false])));
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      setGlimpsed((old) => {
        const now = new Map(old);
        // The buttons are at the end of a card. Without them it is only half of a question.
        for (const { target, isIntersecting, boundingClientRect, rootBounds } of entries) now.set((target as HTMLElement).dataset.card ?? "", isIntersecting && boundingClientRect.bottom <= (rootBounds?.bottom ?? Infinity) + 8);
        return now;
      });
      setSeen((old) => {
      const now = new Set(old);
      for (const { target, intersectionRatio, intersectionRect, rootBounds } of entries) {
        const id = (target as HTMLElement).dataset.card ?? "";
        // Its options should be in sight too. A card taller than the window counts when it fills half of it.
        const fills = rootBounds !== null && intersectionRect.height >= rootBounds.height / 2;
        if (intersectionRatio >= 0.7 || fills) now.add(id);
        else now.delete(id);
      }
      return now;
      });
    }, { root: viewport.current, threshold: [0, 0.35, 0.7, 1] });
    const drawn = new Set<string>();
    for (const id of ids.split("\n")) {
      const card = find(id);
      if (!card || !viewport.current?.contains(card)) continue;
      drawn.add(id);
      observer.observe(card);
    }
    const absent = ids.split("\n").filter((id) => !drawn.has(id));
    setGlimpsed((old) => new Map([...old, ...absent.map((id) => [id, false] as const)]));
    setSeen((old) => new Set([...old].filter((id) => drawn.has(id))));
    return () => observer.disconnect();
  }, [ids, viewport, rows]);

  const show = (target: Waiting) => {
    onNavigate();
    if (target.worker) return showWorker(target.worker);
    reach(target.index);
    const card = find(target.card.id);
    if (!card) return;
    reveal(card);
    card.focus({ preventScroll: true });
  };

  // Alt+1–9 works while writing; the bare digit only when nothing is being written.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const digit = /^(?:Digit|Numpad)([1-9])$/.exec(event.code)?.[1] ?? (/^[1-9]$/.test(event.key) ? event.key : null);
    if (!digit || event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (document.querySelector('[role="dialog"],dialog:modal')) return;
    const writing = event.target instanceof Element && event.target.closest("input,textarea,select,[contenteditable=true]");
    if (writing && !event.altKey) return;
    const target = waiting.find((one) => !one.worker && choices(one).length > 0);
    const choice = target && choices(target)[Number(digit) - 1];
    if (!target || choice === undefined) return;
    event.preventDefault();
    // An answer to a question out of sight would be a guess, so the first press shows it.
    const visible = typeof IntersectionObserver === "undefined" || seen.has(target.card.id);
    if (visible && find(target.card.id)) onAnswer(target.card.id, choice);
    else show(target);
  });
  // In place as soon as the question is drawn, so a quick key press is not lost.
  useLayoutEffect(() => {
    const listen = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  const hidden = waiting.filter(({ card }) => glimpsed.get(card.id) === false && !seen.has(card.id));
  const target = hidden[next % Math.max(1, hidden.length)];
  // The way down is not needed over a question that is already in sight.
  if (!target) return waiting.some(({ card }) => glimpsed.get(card.id)) ? <span data-asks hidden /> : null;
  return (
    <div role="status" aria-label="Waiting for you" className="pointer-events-auto flex items-center gap-2 rounded-xl border border-amber-500/50 bg-popover py-1 pr-1 pl-3 text-sm shadow-sm">
      {waiting.length > 1 && <span className="shrink-0 font-medium text-amber-900 dark:text-amber-200">{waiting.length} waiting</span>}
      <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere" title={cardTitle(target.card)}>
        {cardTitle(target.card)}
      </span>
      <Button size="xs" variant="outline" className="shrink-0" onClick={() => {
        show(target);
        // Without this the same worker's question would come up again and again.
        setNext((value) => (target.worker ? value + 1 : 0));
      }}>
        Show
        <IconArrowRight data-icon="inline-end" />
      </Button>
    </div>
  );
}
