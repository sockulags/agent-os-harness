import { useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";

import { cn } from "@/lib/utils";
import { CHART } from "./chart-data";
import { PRESENTED, showSteps, standStill } from "./motion";
import { drawSlide, lockFrame, HEIGHT, PLACE, rewritten, WIDTH, writable, type Deck, type Slide } from "./deck";
import { playShown } from "./media";

export interface FrameHandle {
  write(place: number): void;
  drawn(): { slide: Slide; node: HTMLElement } | null;
  at(place: number): Element | null;
  /** While something is moved, the slide is not drawn anew. */
  hold(on: boolean): void;
  /** The drawn slide shows already what this source says. */
  shows(source: string): void;
  chart(number: number): HTMLElement | null;
  /** Which of the slide's charts this place is part of. */
  chartOf(place: number): number | null;
}

/** Nothing glides to where it is dragged. */
const EDITED = "[data-squad-slide], [data-squad-slide] * { transition: none !important; }";

interface Props {
  deck: Deck;
  index: number;
  picture(path: string): Promise<string>;
  /** Film and sound stay silent and empty without it. */
  media?(path: string): Promise<string>;
  className?: string;
  /** When presenting: how many clicks have brought something onto the slide. */
  step?: number;
  /** Only the slide that everyone looks at plays its film and sound. Others leave this out. */
  playing?: boolean;
  /** Shows the step as it ends, without the way there. */
  still?: boolean;
  /** The slide is drawn, before it is seen. */
  onDrawn?(slide: HTMLElement): void;
  /** Without these the slide is only a picture. */
  picked?: number | null;
  noted?: number[];
  pick?(place: number | null): void;
  edit?(drawn: Slide, source: string): void;
  /** A chart was opened for its numbers. */
  onChart?(number: number): void;
  onKey?(event: KeyboardEvent): void;
  onOverflow?(over: boolean): void;
  /** Pictures, film and sound that were pasted or dropped, and where. */
  onFiles?(files: File[], at?: { x: number; y: number }): void;
  ref?: Ref<FrameHandle>;
}

/** One slide at its own size, scaled to the room there is. Nothing in it runs. */
export function SlideFrame({ deck, index, picture, media, className, step, still = false, playing, onDrawn, picked, noted, pick, edit, onChart, onKey, onOverflow, onFiles, ref }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const drawn = useRef<{ slide: Slide; node: HTMLElement } | null>(null);
  const done = useRef("");
  const writing = useRef<HTMLElement | null>(null);
  const held = useRef(false);
  const shows = useRef("");
  const [scale, setScale] = useState(0);
  const [again, redraw] = useState(0);
  const slide = deck.slides[index];
  // The other slides are not seen, so their changes need no new drawing.
  const lookOf = (source?: string) => `${index}/${deck.slides.length}\n${deck.design}\n${source}`;
  const look = lookOf(slide?.source);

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
    if (!page || !slide || writing.current || held.current) return;
    // Drawing the same again would stop what is moving.
    if (done.current === look) return;
    done.current = look;
    if (shows.current === look && drawn.current) {
      drawn.current = { slide, node: drawn.current.node };
      return onDrawn?.(drawn.current.node);
    }
    const plays = playing !== undefined;
    const node = drawSlide(page, deck, index, { picture, media: media ?? (() => Promise.reject(new Error("Nothing plays here."))), plays }, step === undefined ? EDITED : PRESENTED);
    drawn.current = node && { slide, node };
    if (step !== undefined && node) showSteps(node, step, false);
    if (step === undefined || still) standStill(page);
    if (node && plays) playShown(node, playing);
    if (node) onDrawn?.(node);
    if (node) onOverflow?.(node.scrollHeight > HEIGHT + 2 || node.scrollWidth > WIDTH + 2);
  });
  useLayoutEffect(() => { draw(); }, [look, again]);

  useLayoutEffect(() => {
    if (step === undefined || !drawn.current) return;
    showSteps(drawn.current.node, step, !still);
    if (playing !== undefined) playShown(drawn.current.node, playing);
  }, [step, still, playing]);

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
    done.current = "";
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
  const chartOf = (node: Element | null) => { const number = charts().findIndex((chart) => chart.contains(node)); return number < 0 ? null : number; };
  useImperativeHandle(ref, () => ({
    write: (place) => { const node = at(place); if (node) write(node); },
    drawn: () => drawn.current, at,
    hold: (on) => { held.current = on; if (!on) redraw((count) => count + 1); },
    shows: (source) => { shows.current = lookOf(source); },
    chart: (number) => charts()[number] ?? null,
    chartOf: (place) => chartOf(at(place)),
  }));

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
    pick(Number(node.getAttribute(PLACE)));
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
    const files = [...event.clipboardData?.files ?? []];
    if (files.length && onFiles && !event.clipboardData?.getData("text/plain")) {
      event.preventDefault();
      finish(true);
      return onFiles(files);
    }
    if (!writing.current) return;
    event.preventDefault();
    writing.current.ownerDocument.execCommand("insertText", false, (event.clipboardData?.getData("text/plain") ?? "").replace(/\s+/g, " "));
  });
  const drop = useEffectEvent((event: DragEvent) => {
    if (!onFiles || !event.dataTransfer?.types.includes("Files")) return;
    const page = frame.current!.contentDocument!;
    const over = event.type !== "drop" && !(event.type === "dragleave" && !event.relatedTarget);
    page.documentElement.toggleAttribute("data-squad-drop", over);
    if (event.type === "dragleave") return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (event.type === "drop") {
      finish(true);
      onFiles([...event.dataTransfer.files], { x: event.clientX, y: event.clientY });
    }
  });
  const leave = useEffectEvent(() => finish(true));
  // The panel can close in the middle of a word.
  useEffect(() => () => leave(), []);
  const active = Boolean(pick);
  useLayoutEffect(() => {
    const page = frame.current?.contentDocument;
    if (!page || !active) return;
    const events: [string, (event: never) => void][] = [["click", choose], ["dblclick", open], ["pointerover", over], ["pointerout", over], ["keydown", key], ["paste", paste], ["focusout", leave],
      ["dragover", drop], ["dragleave", drop], ["drop", drop]];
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
