import { useEffect, useState, type ReactNode } from "react";
import { IconMinus, IconPlus } from "@tabler/icons-react";

import type { SlidePlace } from "@/contracts/SlidePlace";
import type { Deck } from "./deck";
import { shownAt, stepsOn } from "./place";
import { SlideFrame } from "./SlideFrame";
import { Stage } from "./Stage";

export const SIZES = [16, 20, 24, 30, 38, 48];

const two = (value: number) => String(value).padStart(2, "0");
export function elapsed(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return `${hours ? `${hours}:${two(minutes)}` : minutes}:${two(seconds % 60)}`;
}

function Times({ since, restart }: { since: number; restart(): void }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [since]);
  return <>
    <button type="button" onClick={restart} title="Start the time again" aria-label={`Time so far ${elapsed(now - since)}, start again`}
      className="h-10 rounded-lg px-2 text-2xl font-medium tabular-nums hover:bg-white/10">{elapsed(now - since)}</button>
    <time className="px-2 text-base text-white/65 tabular-nums">{new Date(now).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>
  </>;
}

interface Props {
  deck: Deck;
  place: SlidePlace;
  picture(path: string): Promise<string>;
  media(path: string): Promise<string>;
  /** The slide plays here when the audience has no window of its own. */
  playing: boolean;
  since: number;
  restart(): void;
  size: number;
  resize(step: 1 | -1): void;
  move(forward: boolean): void;
  /** What the speaker can press. */
  children: ReactNode;
}

/** What only the speaker sees: this slide, the next one, the notes and the time. */
export function Speaker({ deck, place, picture, media, playing, since, restart, size, resize, move, children }: Props) {
  const at = shownAt(deck, place);
  const steps = stepsOn(deck, at);
  const step = Math.min(place.step, steps);
  const next = step < steps ? { at, step: step + 1 } : at < deck.slides.length - 1 ? { at: at + 1, step: 0 } : null;
  const lines = deck.slides[at]?.notes?.lines ?? [];
  const button = "grid size-10 place-items-center rounded-full hover:bg-white/15 disabled:opacity-30";
  return (
    <div className="grid h-full w-full grid-cols-[3fr_2fr] grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-x-4 gap-y-3 overflow-hidden p-3 pt-[max(.75rem,env(safe-area-inset-top))] text-white landscape:md:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] landscape:md:grid-rows-[auto_auto_minmax(0,1fr)] landscape:md:gap-x-7 landscape:md:px-7 landscape:md:py-5">
      <div className="col-span-2 flex items-center justify-between"><Times since={since} restart={restart} /></div>
      <div className="landscape:md:row-span-2">
        <button type="button" tabIndex={-1} aria-label="Go on" onClick={() => move(true)} className="relative block w-full cursor-default overflow-hidden rounded-lg ring-1 ring-white/20 landscape:md:max-w-[calc((100dvh-10rem)*16/9)]">
          <Stage deck={deck} place={{ ...place, black: false }} picture={picture} media={media} playing={playing && !place.black} />
          {place.black && <span className="absolute inset-0 grid place-items-center bg-black/75 text-base">The screen is black</span>}
        </button>
        <div className="hidden pt-4 landscape:md:flex">{children}</div>
      </div>
      <div>
        <div className="relative aspect-video overflow-hidden rounded-lg ring-1 ring-white/20 landscape:md:max-w-[calc(38dvh*16/9)]">
          {next ? <SlideFrame deck={deck} index={next.at} picture={picture} media={media} step={next.step} still />
            : <p className="grid h-full place-items-center bg-white/6 text-sm text-white/65">That was the last slide</p>}
        </div>
        <p className="pt-1.5 text-[13px] text-white/65">{next ? next.at === at ? `Next: step ${next.step} of ${steps}` : "Next slide" : "End"}</p>
      </div>
      <section aria-label="Notes" className="col-span-2 flex min-h-0 flex-col landscape:md:col-span-1 landscape:md:col-start-2">
        <div className="flex items-center text-[13px] text-white/65">
          <span className="mr-auto">Notes</span>
          <button type="button" className={button} aria-label="Smaller notes" title="Smaller (-)" disabled={size === SIZES[0]} onClick={() => resize(-1)}><IconMinus className="size-4.5" /></button>
          <button type="button" className={button} aria-label="Larger notes" title="Larger (+)" disabled={size === SIZES.at(-1)} onClick={() => resize(1)}><IconPlus className="size-4.5" /></button>
        </div>
        <div key={at} tabIndex={0} role="group" aria-label="What to say" className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain rounded-md pr-2 pb-6 leading-[1.45] outline-none focus-visible:ring-2 focus-visible:ring-white/40" style={{ fontSize: size }}>
          {lines.length ? lines.map(({ text }, index) => <p key={index} className="mb-[.55em] max-w-[42em] wrap-anywhere">{text || "\u00a0"}</p>)
            : <p className="text-base text-white/50">No notes for this slide</p>}
        </div>
      </section>
      <div className="col-span-2 flex justify-center pb-[env(safe-area-inset-bottom)] landscape:md:hidden">{children}</div>
    </div>
  );
}
