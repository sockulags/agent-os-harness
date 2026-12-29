import { Text } from "@codemirror/state";

import { difference, incoming } from "@/files/merge";
import { besides, readDeck, type Slide } from "./deck";
import { notesText } from "./notes";

const wordsOf = ({ places }: Slide) => new Set(places[0]?.texts.flatMap(({ value }) => value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) ?? []);
/** How much of the slide's text is still on the other one. */
function alike(old: Slide, now: Slide) {
  const [before, after] = [wordsOf(old), wordsOf(now)];
  return before.size ? [...before].filter((word) => after.has(word)).length / before.size : 0;
}

/** Where a slide that was read earlier is among the slides now, or -1 when it is gone. */
export function slideNow(slides: Slide[], seen: Slide): number {
  const old = besides(seen);
  const at = old.indexOf(seen);
  const same = (a?: Slide, b?: Slide) => a !== undefined && a.source === b?.source;
  let start = 0;
  while (start < old.length && same(old[start], slides[start])) start++;
  let end = 0;
  while (end < Math.min(old.length, slides.length) - start && same(old.at(-1 - end), slides.at(-1 - end))) end++;
  if (at < start) return at;
  if (at >= old.length - end) return at + slides.length - old.length;
  const moved = slides.findIndex((slide) => same(slide, seen));
  if (moved >= 0) return moved;

  // It was changed. The slides around it that are as they were tell which one it became.
  let [low, high] = [start - 1, slides.length - end];
  let [before, after] = [start - 1, old.length - end];
  for (let near = at - 1; near >= start; near--) {
    const found = slides.findIndex((slide, index) => index > low && index < high && same(slide, old[near]));
    if (found >= 0) { [low, before] = [found, near]; break; }
  }
  for (let near = at + 1; near < old.length - end; near++) {
    const found = slides.findIndex((slide, index) => index > low && index < high && same(slide, old[near]));
    if (found >= 0) { [high, after] = [found, near]; break; }
  }
  if (high - low === after - before) return low + at - before;
  const [best] = slides.map((slide, index) => ({ index, part: index > low && index < high ? alike(seen, slide) : 0 })).sort((a, b) => b.part - a.part);
  return best && best.part >= 0.5 ? best.index : -1;
}

const tags = (source: string) => source.match(/<\/[^>]*>|<[a-z][^\s/>]*/gi) ?? [];

/** What the user did on a drawn slide, as changes to the file as it is now. Null when its slide is gone. */
export function slideEdit(slides: Slide[], drawn: Slide, edited: string) {
  if (edited === drawn.source) return [];
  const slide = slides[slideNow(slides, drawn)];
  if (!slide) return null;
  const lines = (text: string) => Text.of(text.split("\n"));
  const base = lines(drawn.source);
  const changes = incoming(base, difference(base, lines(slide.source)), lines(edited));
  // Two people can write in the same words. Their letters may mix, but never their tags.
  const known = new Set([...tags(slide.source), ...tags(edited)]);
  const result = changes.apply(lines(slide.source)).toString();
  if (tags(result).some((tag) => !known.has(tag)) || readDeck(result).slides[0]?.source !== result) return null;
  const list: { from: number; to: number; insert: Text }[] = [];
  changes.iterChanges((from, to, _fromB, _toB, insert) => list.push({ from: slide.from + from, to: slide.from + to, insert }));
  return list;
}

/** The new words in an edit that has nowhere to go, so that the user still has them. */
export function wordsIn(drawn: Slide, edited: string): string {
  const now = readDeck(edited).slides[0];
  if (!now) return "";
  const had = new Set(drawn.places[0]?.texts.map(({ value }) => value));
  const texts = now.places[0]?.texts.filter(({ value }) => value.trim() && !had.has(value)).map(({ value }) => value.trim()) ?? [];
  const notes = notesText(now);
  return [...texts, ...notes === notesText(drawn) ? [] : [notes]].join(" ").slice(0, 2000);
}
