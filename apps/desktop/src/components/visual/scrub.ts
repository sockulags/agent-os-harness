import { sleep, Spring, wake } from "./motion";

export const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(high, x));

interface Scrub {
  start: number;
  /** Where the handle comes to rest, from 0 to 1. Without them it stays where it was left. */
  stops?: number[];
  /** Draws the handle at `x` of the width; `at` counts the stops, such as 1.5 halfway from the second to the third. */
  draw(x: number, at: number, width: number): void;
  /** What a screen reader hears at a stop, or at a share of the width. */
  say(value: number): string;
}

/** The gesture all parts share. The finger only sets a target; a spring draws every frame, so nothing jumps. */
export function scrub(stage: HTMLElement, { start, stops, draw, say }: Scrub): () => void {
  const spring = new Spring(start);
  let width = 0, left = 0, offset = 0, held: number | null = null, told = -1;
  const between = (x: number) => {
    if (!stops) return x;
    let i = 0;
    while (i < stops.length - 2 && x > stops[i + 1]!) i++;
    return i + clamp((x - stops[i]!) / (stops[i + 1]! - stops[i]!), 0, 1);
  };
  const nearest = (x: number) => stops!.reduce((best, stop, i) => Math.abs(stop - x) < Math.abs(stops![best]! - x) ? i : best, 0);
  const tell = () => {
    const value = stops ? nearest(spring.to) : Math.round(spring.to * 100);
    if (value === told) return;
    told = value;
    stage.setAttribute("aria-valuenow", String(stops ? value + 1 : value));
    stage.setAttribute("aria-valuetext", say(value));
  };
  const frame = (seconds: number) => {
    const more = spring.step(seconds, held === null ? 15 : 42);
    draw(spring.x, between(spring.x), width);
    return more;
  };
  const go = (x: number) => {
    spring.to = stops ? clamp(x, stops[0]!, stops.at(-1)!) : clamp(x, 0.02, 0.98);
    tell();
    wake(frame);
  };
  const release = () => {
    held = null;
    if (stops) go(stops[nearest(spring.to)]!);
  };
  const down = (event: PointerEvent) => {
    if (event.button || held !== null || !width) return;
    left = stage.getBoundingClientRect().left;
    const x = event.clientX - left, handle = spring.x * width;
    offset = Math.abs(x - handle) < 30 ? handle - x : 0;
    held = event.pointerId;
    stage.setPointerCapture?.(event.pointerId);
    // A finger that lands here may only be on its way to scroll the thread.
    if (event.pointerType === "mouse") go((x + offset) / width);
  };
  const move = (event: PointerEvent) => { if (event.pointerId === held) go((event.clientX - left + offset) / width); };
  const up = (event: PointerEvent) => {
    if (event.pointerId !== held) return;
    move(event);
    release();
  };
  const cancel = (event: PointerEvent) => { if (event.pointerId === held) release(); };
  const key = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
    const edge = { Home: 0, End: 1 }[event.key];
    if (event.ctrlKey || event.metaKey || event.altKey || (step === undefined && edge === undefined)) return;
    event.preventDefault();
    if (step === undefined) go(edge!);
    else go(stops ? stops[clamp(nearest(spring.to) + step, 0, stops.length - 1)]! : spring.to + step * 0.05);
  };
  const measure = () => {
    width = stage.clientWidth;
    draw(spring.x, between(spring.x), width);
  };
  stage.setAttribute("aria-valuemin", stops ? "1" : "0");
  stage.setAttribute("aria-valuemax", String(stops ? stops.length : 100));
  tell();
  measure();
  const off = new AbortController();
  const { signal } = off;
  stage.addEventListener("pointerdown", down, { signal });
  stage.addEventListener("pointermove", move, { signal });
  stage.addEventListener("pointerup", up, { signal });
  stage.addEventListener("pointercancel", cancel, { signal });
  stage.addEventListener("keydown", key, { signal });
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
  observer?.observe(stage);
  return () => {
    off.abort();
    observer?.disconnect();
    sleep(frame);
  };
}
