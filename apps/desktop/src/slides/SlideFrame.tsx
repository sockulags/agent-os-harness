import { useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";

import { cn } from "@/lib/utils";
import { CHART } from "./chart-data";
import { PRESENTED, showSteps, standStill } from "./motion";
import { drawSlide, lockFrame, HEIGHT, PLACE, rewritten, WIDTH, writable, type Deck, type Slide } from "./deck";

export interface Picked {
  place: number;
  /** Where it stands, as parts of the slide's width and height. */
  left: number;
  bottom: number;
  text: string;
  writable: boolean;
  /** Which of the slide's charts it is part of. */
  chart: number | null;
}

export interface FrameHandle { write(place: number): void; chart(number: number): HTMLElement | null }

interface Props {
  deck: Deck;
  index: number;
  picture(path: string): Promise<string>;
  className?: string;
  /** When presenting: how many clicks have brought something onto the slide. */
  step?: number;
  /** The slide is drawn, before it is seen. */
  onDrawn?(slide: HTMLElement): void;
  /** Without these the slide is only a picture. */
  picked?: number | null;
  noted?: number[];
  pick?(picked: Picked | null): void;
  edit?(drawn: Slide, source: string): void;
  /** A chart was opened for its numbers. */
  onChart?(number: number): void;
  onKey?(event: KeyboardEvent): void;
  onOverflow?(over: boolean): void;
  ref?: Ref<FrameHandle>;
}

/** One slide at its own size, scaled to the room there is. Nothing in it runs. */
export function SlideFrame({ deck, index, picture, className, step, onDrawn, picked, noted, pick, edit, onChart, onKey, onOverflow, ref }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const drawn = useRef<{ slide: Slide; node: HTMLElement } | null>(null);
  const done = useRef("");
  const writing = useRef<HTMLElement | null>(null);
  const [scale, setScale] = useState(0);
  const [again, redraw] = useState(0);
  const slide = deck.slides[index];
  // The other slides are not seen, so their changes need no new drawing.
  const look = `${index}/${deck.slides.length}\n${deck.design}\n${slide?.source}`;

  useLayoutEffect(() => {
    const fit = () => setScale(box.current!.clientWidth / WIDTH);
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(fit);
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);

  // The policy stands before anything of the deck is in the frame, and lasts as long as the frame.
  useLayoutEffect(() => { lockFrame(frame.current!.contentDocument!); }, []);
  const draw = useEffectEvent(() => {
    const page = frame.current?.contentDocument;
    // What the user is writing stays until it is done, and is then joined with what changed.
    if (!page || !slide || writing.current) return;
    // Drawing the same again would stop what is moving.
    const what = `${again}/${look}`;
    if (done.current === what) return;
    done.current = what;
    const node = drawSlide(page, deck, index, picture, step === undefined ? "" : PRESENTED);
    drawn.current = node && { slide, node };
    if (step === undefined) standStill(page);
    else if (node) showSteps(node, step, false);
    if (node) onDrawn?.(node);
    if (node) onOverflow?.(node.scrollHeight > HEIGHT + 2 || node.scrollWidth > WIDTH + 2);
  });
  useLayoutEffect(() => { draw(); }, [look, again]);

  useLayoutEffect(() => { if (step !== undefined && drawn.current) showSteps(drawn.current.node, step, true); }, [step]);

  const at = (place: number) => drawn.current?.node.closest(`[${PLACE}="${place}"]`) ?? drawn.current?.node.querySelector(`[${PLACE}="${place}"]`) ?? null;
  const show = (name: string, places: number[]) => {
    const node = drawn.current?.node;
    if (!node) return;
    for (const old of [node, ...node.querySelectorAll(`[${name}]`)]) old.removeAttribute(name);
    for (const place of places) at(place)?.setAttribute(name, "");
  };
  const mark = useEffectEvent(() => {
    show("data-squad-noted", noted ?? []);
    show("data-squad-picked", picked === null || picked === undefined ? [] : [picked]);
  });
  const notes = noted?.join();
  useLayoutEffect(() => { mark(); }, [look, again, notes, picked]);

  const finish = (keep: boolean) => {
    const node = writing.current;
    if (!node || !drawn.current) return;
    writing.current = null;
    node.removeAttribute("contenteditable");
    const { slide } = drawn.current;
    const place = slide.places[Number(node.getAttribute(PLACE))];
    if (keep && place) edit?.(slide, rewritten(slide, place, node));
    // Draws what the file holds now, also when nothing came of the writing.
    redraw((count) => count + 1);
  };
  const write = (target: Element, point?: { x: number; y: number }) => {
    const node = edit ? writable(target) : null;
    if (!node || !node.hasAttribute(PLACE)) return;
    if (writing.current === node) return;
    finish(true);
    if (!node.isConnected) return;
    pick?.(null);
    writing.current = node;
    node.setAttribute("contenteditable", "true");
    node.focus();
    const page = node.ownerDocument;
    const range = point ? page.caretRangeFromPoint?.(point.x, point.y) : null;
    const selection = page.getSelection();
    if (range && node.contains(range.startContainer)) selection?.setBaseAndExtent(range.startContainer, range.startOffset, range.startContainer, range.startOffset);
    else selection?.selectAllChildren(node);
  };
  const charts = () => [...drawn.current?.node.querySelectorAll<HTMLElement>(CHART) ?? []];
  const chartOf = (node: Element) => { const number = charts().findIndex((chart) => chart.contains(node)); return number < 0 ? null : number; };
  useImperativeHandle(ref, () => ({ write: (place) => { const node = at(place); if (node) write(node); }, chart: (number) => charts()[number] ?? null }));

  const find = (event: Event) => {
    const target = event.target as Element | null;
    return drawn.current?.node.contains(target) ? target!.closest(`[${PLACE}]`) : null;
  };
  const choose = useEffectEvent((event: MouseEvent) => {
    // Links lead away from the slides.
    event.preventDefault();
    const node = find(event);
    if (writing.current?.contains(node)) return;
    if (writing.current) return finish(true);
    if (!node || !pick) return pick?.(null);
    const { left, bottom } = node.getBoundingClientRect();
    pick({
      place: Number(node.getAttribute(PLACE)), left: Math.max(0, left) / WIDTH, bottom: Math.min(HEIGHT, bottom) / HEIGHT,
      text: (node.textContent ?? "").replace(/\s+/g, " ").trim(), writable: writable(node) !== null, chart: chartOf(node),
    });
  });
  const open = useEffectEvent((event: MouseEvent) => {
    const node = find(event);
    const chart = node && chartOf(node);
    if (onChart && typeof chart === "number" && !writable(node!)) {
      pick?.(null);
      onChart(chart);
    }
    else if (node) write(node, { x: event.clientX, y: event.clientY });
  });
  const over = useEffectEvent((event: Event) => {
    if (!pick || writing.current) return;
    const node = event.type === "pointerover" && (event as PointerEvent).pointerType !== "touch" ? find(event) : null;
    const place = node?.getAttribute(PLACE);
    show("data-squad-over", place && place !== "0" ? [Number(place)] : []);
  });
  const key = useEffectEvent((event: KeyboardEvent) => {
    if (!writing.current) return onKey?.(event);
    if (event.isComposing) return;
    if (event.key === "Enter" && !event.shiftKey) finish(true);
    else if (event.key === "Escape") finish(false);
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") finish(true);
    else return;
    event.preventDefault();
    event.stopPropagation();
  });
  const paste = useEffectEvent((event: ClipboardEvent) => {
    if (!writing.current) return;
    event.preventDefault();
    writing.current.ownerDocument.execCommand("insertText", false, (event.clipboardData?.getData("text/plain") ?? "").replace(/\s+/g, " "));
  });
  const leave = useEffectEvent(() => finish(true));
  // The panel can close in the middle of a word.
  useEffect(() => () => leave(), []);
  const active = Boolean(pick);
  useLayoutEffect(() => {
    const page = frame.current?.contentDocument;
    if (!page || !active) return;
    const events: [string, (event: never) => void][] = [["click", choose], ["dblclick", open], ["pointerover", over], ["pointerout", over], ["keydown", key], ["paste", paste], ["focusout", leave]];
    for (const [name, listener] of events) page.addEventListener(name, listener as EventListener);
    return () => { for (const [name, listener] of events) page.removeEventListener(name, listener as EventListener); };
  }, [active]);

  return (
    <div ref={box} className={cn("relative aspect-video overflow-hidden bg-white", className)}>
      <iframe ref={frame} title={`Slide ${index + 1}`} tabIndex={active ? 0 : -1} onPointerLeave={() => show("data-squad-over", [])}
        className={cn("absolute top-0 left-0 origin-top-left border-0", !active && "pointer-events-none")}
        style={{ width: WIDTH, height: HEIGHT, transform: `scale(${scale})`, colorScheme: "light" }} />
    </div>
  );
}
