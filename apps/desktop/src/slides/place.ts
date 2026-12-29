import type { SlidePlace } from "@/contracts/SlidePlace";
import { sectionOf, type Deck } from "./deck";
import { stepCount } from "./motion";

export const startAt = (at: number): SlidePlace => ({ at, step: 0, last: null, turn: 0, black: false });

export const shownAt = (deck: Deck, place: SlidePlace) => Math.max(0, Math.min(place.at, deck.slides.length - 1));

export function stepsOn(deck: Deck, index: number) {
  const slide = sectionOf(deck, index);
  return slide ? stepCount(slide) : 0;
}

/** Shows the next thing. A black screen first gets its slide back. */
export function forward(deck: Deck, place: SlidePlace): SlidePlace {
  if (place.black) return { ...place, black: false };
  const at = shownAt(deck, place);
  if (place.step < stepsOn(deck, at)) return { ...place, at, step: place.step + 1 };
  return at < deck.slides.length - 1 ? { at: at + 1, step: 0, last: at, turn: place.turn + 1, black: false } : place;
}

/** Back shows a slide as it was left, with everything on it. */
export function back(deck: Deck, place: SlidePlace): SlidePlace {
  if (place.black) return { ...place, black: false };
  const at = shownAt(deck, place);
  const step = Math.min(place.step, stepsOn(deck, at));
  if (step > 0) return { ...place, at, step: step - 1 };
  return at > 0 ? { at: at - 1, step: stepsOn(deck, at - 1), last: null, turn: place.turn + 1, black: false } : place;
}

export function goTo(deck: Deck, place: SlidePlace, to: number): SlidePlace {
  const at = Math.max(0, Math.min(deck.slides.length - 1, to));
  return at === shownAt(deck, place) ? { ...place, black: false } : { at, step: 0, last: null, turn: place.turn + 1, black: false };
}

/** The same slide in a deck that has changed. Others may have come, gone or moved around it. */
export function follow(before: Deck, after: Deck, place: SlidePlace): SlidePlace {
  const source = before.slides[shownAt(before, place)]?.source;
  if (after.slides[place.at]?.source === source) return place;
  const same = after.slides.flatMap((slide, index) => slide.source === source ? [index] : [])
    .sort((a, b) => Math.abs(a - place.at) - Math.abs(b - place.at))[0];
  return same === undefined ? place : { ...place, at: same, last: null, turn: place.turn + 1 };
}
