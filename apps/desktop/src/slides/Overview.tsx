import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { IconX } from "@tabler/icons-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Deck } from "./deck";
import { SlideFrame } from "./SlideFrame";
import { useReorder } from "./useReorder";

interface Props {
  deck: Deck;
  at: number;
  picture(path: string): Promise<string>;
  media(path: string): Promise<string>;
  /** The slides that an agent has changed. */
  changed: readonly number[];
  go(to: number): void;
  close(): void;
  /** Without this the slides stay in their order. */
  order?(from: number, to: number): void;
  menu(index: number): ReactNode;
  /** Keys that mean the same everywhere, such as undo. */
  onKey(event: globalThis.KeyboardEvent): void;
  large?: boolean;
}

/** All slides as small pictures. Only those near the view are drawn. */
export function Overview({ deck, at, picture, media, changed, go, close, order, menu, onKey, large = false }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLUListElement>(null);
  const [near, setNear] = useState<ReadonlySet<number> | null>(null);
  const [chosen, setChosen] = useState(at);
  const [said, setSaid] = useState("");
  const count = deck.slides.length;
  const active = Math.min(chosen, count - 1);
  const focus = (index: number) => grid.current?.children[index]?.querySelector<HTMLElement>("[data-go]")?.focus();
  const follow = useRef<number | null>(at);
  useLayoutEffect(() => {
    if (follow.current === null) return;
    focus(follow.current);
    follow.current = null;
  });
  const put = (from: number, to: number) => {
    order?.(from, to);
    setChosen(to);
    follow.current = to;
    setSaid(`Slide ${from + 1} is now slide ${to + 1} of ${count}`);
  };
  const { drag, ended, on } = useReorder(grid, scroller, order && put);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const watch = new IntersectionObserver((entries) => setNear((known) => {
      const next = new Set(known);
      for (const { target, isIntersecting } of entries) {
        const index = [...grid.current?.children ?? []].indexOf(target);
        if (isIntersecting) next.add(index);
        else next.delete(index);
      }
      return next;
    }), { root: scroller.current, rootMargin: "250px 0px" });
    for (const tile of grid.current!.children) watch.observe(tile);
    return () => watch.disconnect();
  }, [count]);

  const key = (event: KeyboardEvent, index: number) => {
    const tiles = [...grid.current!.children] as HTMLElement[];
    const row = tiles.filter(({ offsetTop }) => offsetTop === tiles[0]!.offsetTop).length || 1;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: row, ArrowUp: -row, Home: -count, End: count }[event.key];
    if (!step || event.altKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    const to = index + step;
    const inside = Math.max(0, Math.min(count - 1, to));
    if (event.ctrlKey || event.metaKey) { if (order && inside !== index) put(index, inside); }
    // Up from the first row or down from the last one stays where it is.
    else if (Math.abs(step) === 1 || Math.abs(step) === count || to === inside) { setChosen(inside); focus(inside); }
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col" role="group" aria-label="All slides"
      onKeyDown={(event) => {
        // The menus are drawn elsewhere, and keep their own keys.
        if (!event.currentTarget.contains(event.target as Node)) return;
        const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
        if (event.key === "Escape" || (plain && event.key.toLowerCase() === "o")) {
          event.preventDefault();
          event.stopPropagation();
          close();
        } else if (!plain) onKey(event.nativeEvent);
      }}>
      <div className={cn("flex min-h-10 shrink-0 items-center gap-2 px-4 text-[13px]", large && "py-2 md:px-8")}>
        <span className="tabular-nums">{count === 1 ? "1 slide" : `${count} slides`}</span>
        {order && count > 1 && <span className="truncate text-muted-foreground"><span className="pointer-coarse:hidden">Drag to reorder</span><span className="hidden pointer-coarse:inline">Hold and drag to reorder</span></span>}
        <Button size="sm" variant="ghost" className="ml-auto size-8 p-0 pointer-coarse:size-10" aria-label="Close all slides" title="Close (Esc)" onClick={close}><IconX className="size-4.5" /></Button>
      </div>
      <div ref={scroller} className={cn("min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4 pt-1 pb-6", large && "md:px-8")}>
        <ul ref={grid} className={cn("relative grid gap-x-4 gap-y-3 select-none", large ? "grid-cols-[repeat(auto-fill,minmax(min(100%,150px),1fr))] md:grid-cols-[repeat(auto-fill,minmax(230px,1fr))] md:gap-x-6 md:gap-y-5" : "grid-cols-[repeat(auto-fill,minmax(min(100%,150px),1fr))]")}>
          {deck.slides.map((slide, index) => {
            const from = drag?.from === index;
            const drawn = near === null ? typeof IntersectionObserver === "undefined" : near.has(index);
            const before = drag && drag.to === index && drag.to < drag.from;
            const after = drag && drag.to === index && drag.to > drag.from;
            return (
              // The key is the place: a frame that moves in the page loses what is drawn in it.
              <li key={index} className={cn("relative min-w-0", from && "z-10 opacity-90")}>
                {(before || after) && <span aria-hidden data-drop className={cn("absolute z-20 top-0 bottom-9 w-[3px] rounded-full bg-primary", before ? "-left-[9.5px]" : "-right-[9.5px]")} />}
                <div className={cn("relative aspect-video overflow-hidden rounded-lg bg-white ring-1 ring-foreground/15", index === at && "ring-2 ring-primary ring-offset-2 ring-offset-background", from && "shadow-xl")}>
                  {drawn && <div aria-hidden className="contents"><SlideFrame deck={deck} index={index} picture={picture} media={media} /></div>}
                  <button type="button" data-go tabIndex={index === active ? 0 : -1} aria-current={index === at || undefined}
                    aria-label={`Slide ${index + 1}${slide.title ? `, ${slide.title}` : ""}${changed.includes(index) ? ", changed" : ""}`}
                    className={cn("absolute inset-0 rounded-lg outline-none [-webkit-touch-callout:none] focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset", drag && "cursor-grabbing")}
                    {...on(index)} onFocus={() => setChosen(index)} onKeyDown={(event) => key(event, index)} onClick={() => { if (!ended()) go(index); }} />
                </div>
                <div className="flex min-h-8 items-center gap-2 pl-0.5 text-[13px]">
                  <span className="tabular-nums">{index + 1}</span>
                  {changed.includes(index) && <span className="text-muted-foreground">Changed</span>}
                  <span className="-mr-1 ml-auto">{drawn && menu(index)}</span>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      <p role="status" className="sr-only">{said}</p>
    </div>
  );
}
