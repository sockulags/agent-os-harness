import type { ChangeSpec } from "@codemirror/state";

import type { Slide } from "./deck";

type At = Pick<Slide, "from" | "to">;

/** Where a slide begins with the comments that stand right above it. Those say what the slide is. */
function head(source: string, slides: readonly At[], index: number) {
  const { from } = slides[index]!;
  const above = source.slice(index ? slides[index - 1]!.to : 0, from);
  const comments = /(?:<!--(?:(?!-->)[^])*-->\s*)+$/.exec(above);
  if (!comments) return from;
  // One on the last line of the slide before it belongs there.
  const line = above.lastIndexOf("\n", comments.index);
  if (line >= 0 && !above.slice(line, comments.index).trim()) return from - comments[0].length;
  const next = comments[0].search(/\n\s*<!--/);
  return next < 0 ? from : from - comments[0].slice(next).trimStart().length;
}

/** Moves one slide to where another stands. Nothing but its own place changes in the file. */
export function moveSlide(source: string, slides: readonly At[], from: number, to: number): ChangeSpec[] {
  if (from === to || !slides[from] || !slides[to]) return [];
  const unit = (index: number) => ({ from: head(source, slides, index), to: slides[index]!.to });
  const own = unit(from);
  const between = (a: number, b: number) => a >= 0 && b < slides.length && !source.slice(slides[a]!.to, unit(b).from).trim();
  const gone = between(from, from + 1) ? { from: own.from, to: unit(from + 1).from }
    : between(from - 1, from) ? { from: slides[from - 1]!.to, to: own.to } : own;
  const space = source.slice(own.to, gone.to) || source.slice(gone.from, own.from) || "\n\n";
  const text = source.slice(own.from, own.to);
  const target = unit(to);
  return [gone, to < from ? { from: target.from, insert: text + space } : { from: target.to, insert: space + text }];
}

/** Where the slide at `at` is when the one at `from` has gone to `to`. */
export function movedTo(at: number, from: number, to: number) {
  if (at === from) return to;
  if (from < at && at <= to) return at - 1;
  return to <= at && at < from ? at + 1 : at;
}
