import { useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";

import type { SlidePlace } from "@/contracts/SlidePlace";
import { sectionOf, type Deck } from "./deck";
import { toggleAt } from "./media";
import { bringIn, transitionOf } from "./motion";
import { shownAt } from "./place";
import { SlideFrame } from "./SlideFrame";

interface Props {
  deck: Deck;
  place: SlidePlace;
  picture(path: string): Promise<string>;
  media(path: string): Promise<string>;
  /** Film and sound play in one window only: the one the audience looks at. */
  playing: boolean;
  ref?: Ref<StageHandle>;
}
/** Stops or goes on with the film at a point on the screen, and says whether one was there. */
export interface StageHandle { toggle(x: number, y: number): boolean }

/** The slide that is on, and while it moves in the one before it. */
export function Stage({ deck, place, picture, media, playing, ref }: Props) {
  const layers = useRef(new Map<number, { box: HTMLElement | null; slide: HTMLElement | null }>());
  const layer = (index: number) => {
    const known = layers.current.get(index) ?? { box: null, slide: null };
    layers.current.set(index, known);
    return known;
  };
  const { turn } = place;
  const [settled, setSettled] = useState(turn);
  const shown = shownAt(deck, place);
  const last = turn === settled || place.last === shown ? null : place.last;
  const move = useEffectEvent(() => {
    const old = last === null ? null : layers.current.get(last);
    const next = layers.current.get(shown);
    const moves = old?.box && old.slide && next?.box && next.slide;
    void (moves ? bringIn(transitionOf(next.slide!), { box: old.box!, slide: old.slide! }, { box: next.box!, slide: next.slide! }) : Promise.resolve())
      .then(() => setSettled(turn));
  });
  useLayoutEffect(() => { move(); }, [turn]);
  useImperativeHandle(ref, () => ({ toggle: (x, y) => playing && !place.black && toggleAt(layers.current.get(shown)?.slide ?? null, x, y) }));
  useEffect(() => {
    // The pictures of the next slide are there when it comes.
    for (const image of sectionOf(deck, shown + 1)?.querySelectorAll("img") ?? []) {
      const path = image.getAttribute("src");
      if (path && !/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(path)) picture(path).catch(() => undefined);
    }
  }, [deck, shown, picture]);
  return (
    <div className="relative aspect-video w-full overflow-hidden bg-black">
      {(last === null ? [shown] : [last, shown]).map((index) => (
        <div key={index} ref={(box) => { layer(index).box = box; }} className="absolute inset-0">
          <SlideFrame deck={deck} index={index} picture={picture} media={media} playing={playing && index === shown && !place.black} step={index === shown ? place.step : Infinity} onDrawn={(slide) => { layer(index).slide = slide; }} />
        </div>
      ))}
      {place.black && <div className="absolute inset-0 bg-black" />}
    </div>
  );
}
