import { useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from "react";
import { IconDots } from "@tabler/icons-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { HEIGHT, PLACE, WIDTH, writable, type Slide } from "./deck";
import type { Box, Guide, Pull } from "./geometry";
import { isSound, placeSigns } from "./media";
import { boxOf, canResize, carrier, Hold, isPicture, layered } from "./move";
import { doubled, withAttribute, withStyle, without, type Styles } from "./source";
import type { FrameHandle } from "./SlideFrame";

/** A slide's source after a change by hand. `mark` is what to mark then, and `small` joins it with the one before in the undo steps. */
export type Edit = (drawn: Slide, source: string, how?: { mark?: number | null; small?: boolean }) => void;
/** Hears the keys first while something is marked, and says whether it took one. */
export interface MarkedHandle { key(event: KeyboardEvent): boolean }

interface Props {
  frame: RefObject<FrameHandle | null>;
  place: number;
  /** Changes each time the slide is drawn. */
  drawing: number;
  pick(place: number | null): void;
  edit?: Edit;
  replace?(place: number): void;
  /** Opens a chart for its numbers. */
  numbers?: ((chart: number) => void) | false;
  comment(): void;
  attach(): void;
  /** Gives the keyboard back to the slides. */
  stay(): void;
  ref?: Ref<MarkedHandle>;
}

const CORNERS: Pull[] = [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: -1, y: 1 }, { x: 1, y: 1 }];
const SIDES: Pull[] = [{ x: -1, y: 0 }, { x: 1, y: 0 }];
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
/** In points of the screen, whatever size the slide has there. */
const SNAP = 6;
const STILL = 4;
const FINGER = 44;
/** What reaches out of the slide still has its handles where they can be reached. */
const at = (value: number, whole: number, side: number) => `clamp(0px, calc(${part(value, whole)} + var(--out) * ${side}), 100%)`;
const part = (value: number, whole: number) => `${value / whole * 100}%`;

interface Drag { hold: Hold | null; begin(): Hold | null; step(hold: Hold, dx: number, dy: number, event: PointerEvent): Guide[]; x: number; y: number; scale: number; id: number; stop(): void }

/** What stands around the marked part of a slide: its handles, the lines it snaps to and what can be done with it. */
export function Marked({ frame, place, drawing, pick, edit, replace, numbers, comment, attach, stay, ref }: Props) {
  const area = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [dragging, setDragging] = useState(false);
  const [alt, setAlt] = useState<string | null>(null);
  const [width, setWidth] = useState(0);
  const drag = useRef<Drag | null>(null);
  const dragged = useRef(false);

  const node = () => frame.current?.at(place) ?? null;
  const slide = () => frame.current?.drawn()?.node ?? null;
  const carried = () => {
    const [on, of] = [node(), slide()];
    return edit && on && of ? carrier(on, of) : null;
  };
  const measure = () => {
    const [on, of] = [node(), slide()];
    setBox(on && boxOf(on));
    setWidth(area.current?.clientWidth ?? 0);
    if (of) placeSigns(of);
  };
  const watch = useEffectEvent(() => {
    const on = node();
    const window = on?.ownerDocument.defaultView;
    if (!on || !window) return;
    const moves = carried();
    moves?.setAttribute("data-squad-movable", "");
    const page = on.ownerDocument;
    const again = () => measure();
    page.addEventListener("load", again, true);
    page.addEventListener("loadedmetadata", again, true);
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(again);
    if (area.current) sizes?.observe(area.current);
    const down = (event: PointerEvent) => press(event);
    const click = (event: MouseEvent) => {
      if (!dragged.current) return;
      dragged.current = false;
      event.stopPropagation();
      event.preventDefault();
    };
    const still = (event: Event) => event.preventDefault();
    page.addEventListener("pointerdown", down);
    page.addEventListener("click", click, true);
    page.addEventListener("dragstart", still);
    return () => {
      moves?.removeAttribute("data-squad-movable");
      page.removeEventListener("load", again, true);
      page.removeEventListener("loadedmetadata", again, true);
      sizes?.disconnect();
      page.removeEventListener("pointerdown", down);
      page.removeEventListener("click", click, true);
      page.removeEventListener("dragstart", still);
    };
  });
  const appear = useEffectEvent(() => measure());
  useLayoutEffect(() => { appear(); return watch(); }, [place, drawing]);

  /** Writes what is drawn already, so nothing is drawn anew. */
  const save = (on: Element, styles: Styles | null, small = false) => {
    const drawn = frame.current?.drawn();
    const at = Number(on.getAttribute(PLACE));
    if (!drawn || !styles || !edit) return false;
    const source = withStyle(drawn.slide.source, drawn.slide.places[at]!, styles);
    if (source === drawn.slide.source) return false;
    frame.current?.shows(source);
    edit(drawn.slide, source, { mark: at, small });
    return true;
  };
  const end = (keep: boolean) => {
    const last = drag.current;
    if (!last) return;
    drag.current = null;
    last.stop();
    setGuides([]);
    setDragging(false);
    if (!last.hold) return;
    dragged.current = true;
    if (!keep || !save(last.hold.node, last.hold.changes)) last.hold.cancel();
    frame.current?.hold(false);
    measure();
    if (keep) stay();
  };
  const follow = (event: PointerEvent) => {
    const now = drag.current;
    if (!now || event.pointerId !== now.id) return;
    const [dx, dy] = [(event.clientX - now.x) * now.scale, (event.clientY - now.y) * now.scale];
    if (!now.hold) {
      const screen = area.current!.clientWidth / WIDTH;
      if (Math.hypot(dx, dy) * screen < STILL) return;
      now.hold = now.begin();
      if (!now.hold) return end(false);
      frame.current?.hold(true);
      setDragging(true);
    }
    setGuides(now.step(now.hold, dx, dy, event));
    setBox(boxOf(now.hold.node));
    const of = slide();
    if (of) placeSigns(of);
  };
  const finish = (event: PointerEvent) => { if (event.pointerId === drag.current?.id) end(event.type === "pointerup"); };
  // The file may change in the middle of a drag, and what is written then must build on that.
  const hands = useRef({ follow, finish });
  useLayoutEffect(() => { hands.current = { follow, finish }; });
  useEffect(() => () => {
    const last = drag.current;
    drag.current = null;
    last?.stop();
    if (!last?.hold) return;
    last.hold.cancel();
    frame.current?.hold(false);
  }, [frame]);

  /** Follows one finger or the mouse, in the slide's own page or around it. */
  const start = (event: PointerEvent, target: Element, scale: number, step: Drag["step"], begin: Drag["begin"]) => {
    if (event.button !== 0 || !event.isPrimary) return;
    end(false);
    dragged.current = false;
    const page = target.ownerDocument;
    // Around the slide, the next move may already be over the slide's own page.
    if (page === document) target.setPointerCapture?.(event.pointerId);
    const move = (event: PointerEvent) => {
      if (drag.current?.hold && !target.hasPointerCapture?.(event.pointerId)) target.setPointerCapture?.(event.pointerId);
      hands.current.follow(event);
    };
    const stop = (event: PointerEvent) => hands.current.finish(event);
    page.addEventListener("pointermove", move);
    page.addEventListener("pointerup", stop);
    page.addEventListener("pointercancel", stop);
    drag.current = {
      hold: null, begin, step, x: event.clientX, y: event.clientY, scale, id: event.pointerId,
      stop: () => {
        page.removeEventListener("pointermove", move);
        page.removeEventListener("pointerup", stop);
        page.removeEventListener("pointercancel", stop);
      },
    };
  };
  const limit = () => SNAP * WIDTH / (area.current?.clientWidth || WIDTH);
  const grab = () => {
    const [on, of] = [carried(), slide()];
    return on && of ? new Hold(on, of) : null;
  };
  const moving: Drag["step"] = (hold, dx, dy, event) => {
    // Shift keeps it level, as people expect from other programs.
    const [x, y] = event.shiftKey ? Math.abs(dx) > Math.abs(dy) ? [dx, 0] : [0, dy] : [dx, dy];
    return hold.move(x, y, event.altKey, limit());
  };
  const press = useEffectEvent((event: PointerEvent) => {
    dragged.current = false;
    const target = event.target as Element;
    if (carried()?.contains(target)) start(event, target, 1, moving, grab);
  });
  const outer = () => WIDTH / (area.current?.clientWidth || WIDTH);

  const nudge = (key: string, by: number, sizes: boolean) => {
    const hold = grab();
    if (!hold || sizes && !canResize(hold.node)) return;
    const [x, y] = ARROWS[key]!;
    if (!sizes) hold.move(x * by, y * by, true);
    // A picture keeps its shape, so each arrow makes it larger or smaller.
    else if (isPicture(hold.node)) hold.resize({ x: 1, y: 1 }, (x || y) * by, (x || y) * by * hold.start.height / hold.start.width, false, true);
    else hold.resize({ x: x ? 1 : 0, y: y ? 1 : 0 }, x * by, y * by, false, true);
    if (!save(hold.node, hold.changes, true)) hold.cancel();
    measure();
  };
  const change = (make: (drawn: Slide) => { source: string; mark: number | null }) => {
    const drawn = frame.current?.drawn();
    if (!drawn || !edit) return;
    const { source, mark } = make(drawn.slide);
    edit(drawn.slide, source, { mark });
    stay();
  };
  const remove = () => change((drawn) => ({ source: without(drawn, drawn.places[place]!), mark: null }));
  const double = () => change((drawn) => { const { source, place: mark } = doubled(drawn, place); return { source, mark }; });
  const attribute = (name: string, value: string | null) => change((drawn) => ({ source: withAttribute(drawn.source, drawn.places[place]!, name, value), mark: place }));
  const reset = () => { const on = carried(); if (on) change((drawn) => { const at = Number(on.getAttribute(PLACE)); return { source: withStyle(drawn.source, drawn.places[at]!, { translate: null }), mark: at }; }); };
  const layer = (front: boolean) => {
    const [on, of] = [carried(), slide()];
    if (!on || !of) return;
    const styles = layered(on, of, front);
    const at = Number(on.getAttribute(PLACE));
    change((drawn) => ({ source: withStyle(withStyle(drawn.source, drawn.places[at]!, styles.own), drawn.places[0]!, styles.slide), mark: at }));
  };

  useImperativeHandle(ref, () => ({
    key: (event) => {
      if (drag.current?.hold) {
        if (event.key === "Escape") end(false);
        event.preventDefault();
        return true;
      }
      if (!place || !edit || event.altKey) return false;
      const command = event.ctrlKey || event.metaKey;
      if (ARROWS[event.key] && carried()) nudge(event.key, event.shiftKey ? 10 : 1, command);
      else if ((event.key === "Delete" || event.key === "Backspace") && !command) remove();
      else if (command && !event.shiftKey && event.key.toLowerCase() === "d") double();
      else return false;
      event.preventDefault();
      return true;
    },
  }));

  const on = node();
  const moves = box && on ? carried() : null;
  const scale = width / WIDTH;
  const [wide, high] = box ? [box.width * scale, box.height * scale] : [0, 0];
  const small = wide < FINGER || high < FINGER;
  const pulls = !moves || moves !== on || !canResize(moves) ? [] : small ? CORNERS.slice(3) : [...CORNERS, ...isPicture(moves) ? [] : SIDES];
  const picture = on && (isPicture(on) || isSound(on)) && on.tagName !== "svg";
  const chart = on ? frame.current?.chartOf(place) ?? null : null;
  const parent = on?.parentElement?.closest(`[${PLACE}]`) ?? null;
  const outside = parent && parent !== slide() ? Number(parent.getAttribute(PLACE)) : null;
  return (
    <div ref={area} className="pointer-events-none absolute inset-0 z-10 [--out:0px] pointer-coarse:[--out:12px]">
      {guides.map(({ axis, at, from, to }) => (
        <div key={axis} data-guide={axis} className="absolute bg-teal-500" style={axis === "x"
          ? { left: part(at, WIDTH), top: part(from, HEIGHT), height: part(to - from, HEIGHT), width: 1 }
          : { top: part(at, HEIGHT), left: part(from, WIDTH), width: part(to - from, WIDTH), height: 1 }} />
      ))}
      {box && small && moves && (
        // A line of words is too thin for a finger on a small screen.
        <div className="pointer-events-auto absolute hidden touch-none pointer-coarse:block" data-pad
          style={{ left: `calc(${part(box.x + box.width / 2, WIDTH)} - ${Math.max(wide, FINGER) / 2}px)`, top: `calc(${part(box.y + box.height / 2, HEIGHT)} - ${Math.max(high, FINGER) / 2}px)`, width: Math.max(wide, FINGER), height: Math.max(high, FINGER) }}
          onPointerDown={(event) => start(event.nativeEvent, event.currentTarget, outer(), moving, grab)}
          onClick={({ clientX, clientY }) => {
            if (dragged.current || !on) return;
            const { left, top } = area.current!.getBoundingClientRect();
            const at = { clientX: (clientX - left) * outer(), clientY: (clientY - top) * outer() };
            on.ownerDocument.elementFromPoint(at.clientX, at.clientY)?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...at }));
          }}
          onDoubleClick={() => { if (on && writable(on)) frame.current?.write(place); }} />
      )}
      {box && pulls.map((pull) => (
        <div key={`${pull.x}${pull.y}`} data-handle={`${pull.x},${pull.y}`}
          className={cn("group pointer-events-auto absolute grid size-5 -translate-1/2 touch-none place-items-center pointer-coarse:size-10",
            pull.y === 0 ? "cursor-ew-resize" : pull.x === pull.y ? "cursor-nwse-resize" : "cursor-nesw-resize", dragging && "opacity-0")}
          // For a finger, most of the handle lies outside, so that the thing itself can still be held.
          style={{ left: at(box.x + (pull.x + 1) / 2 * box.width, WIDTH, pull.x), top: at(box.y + (pull.y + 1) / 2 * box.height, HEIGHT, pull.y) }}
          onMouseDown={(event) => event.preventDefault()}
          onPointerDown={(event) => start(event.nativeEvent, event.currentTarget, outer(), (hold, dx, dy, move) => hold.resize(pull, dx, dy, move.shiftKey, move.altKey, limit()), grab)}>
          <span className="size-2.5 rounded-full bg-white shadow-sm ring-2 ring-teal-500 pointer-coarse:size-3" />
        </div>
      ))}
      {box && !dragging && (
        <Bar box={box} scale={scale}>
          {alt !== null ? (
            <form className="flex w-72 max-w-full items-center gap-1" onKeyDown={(event) => { event.stopPropagation(); if (event.key === "Escape") { setAlt(null); stay(); } }}
              onSubmit={(event) => { event.preventDefault(); setAlt(null); attribute("alt", alt.trim()); }}>
              <Input autoFocus aria-label="Alt text" placeholder="What the picture shows" value={alt} onChange={(event) => setAlt(event.target.value)} className="h-7 text-[13px] pointer-coarse:h-10 pointer-coarse:text-base" />
              <Button type="submit" size="xs" variant="secondary" className="pointer-coarse:h-10">Save</Button>
            </form>
          ) : <>
            <Action onClick={comment}>Comment</Action>
            {picture && replace ? <Action onClick={() => replace(place)}>Replace</Action>
              : edit && on && writable(on) && <Action title="Double-click the text" onClick={() => frame.current?.write(place)}>Edit text</Action>}
            {numbers && chart !== null && <Action title="Double-click the chart" onClick={() => { pick(null); numbers(chart); }}>Edit numbers</Action>}
            <Action onClick={attach} className={cn(edit && place && "max-sm:hidden")}>Add to message</Action>
            {edit && place > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger render={<button type="button" className={cn(ACTION, "grid place-items-center px-1.5 pointer-coarse:min-w-10")} aria-label="More for what is marked"><IconDots className="size-4" /></button>} />
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem className="sm:hidden" onClick={attach}>Add to message</DropdownMenuItem>
                  {on?.tagName === "IMG" && <DropdownMenuItem onClick={() => setAlt(on.getAttribute("alt") ?? "")}>Alt text</DropdownMenuItem>}
                  {on?.tagName === "VIDEO" && <DropdownMenuItem onClick={() => attribute("data-sound", on.hasAttribute("data-sound") ? null : "")}>{on.hasAttribute("data-sound") ? "Play without sound" : "Play with sound"}</DropdownMenuItem>}
                  {outside !== null && <DropdownMenuItem onClick={() => { pick(outside); stay(); }}>Mark the group around it</DropdownMenuItem>}
                  {moves?.style.getPropertyValue("translate") && <DropdownMenuItem onClick={reset}>Reset position</DropdownMenuItem>}
                  {moves && moves === on && <>
                    <DropdownMenuItem onClick={() => layer(true)}>Bring to front</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => layer(false)}>Send to back</DropdownMenuItem>
                  </>}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={double}>Duplicate</DropdownMenuItem>
                  <DropdownMenuItem onClick={remove}>Remove</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>}
        </Bar>
      )}
    </div>
  );
}

const ACTION = "rounded-md px-2.5 py-1 whitespace-nowrap hover:bg-foreground/8 pointer-coarse:min-h-10 pointer-coarse:px-3.5";
const Action = ({ className, ...props }: React.ComponentProps<"button">) => <button type="button" className={cn(ACTION, className)} {...props} />;

/** Stands under the marked part, also below the slide, so that it never covers it. */
function Bar({ box, scale, children }: { box: Box; scale: number; children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(0);
  const x = Math.max(0, box.x * scale);
  const whole = WIDTH * scale;
  const place = useEffectEvent(() => {
    setLeft(Math.max(0, Math.min(x, whole - bar.current!.offsetWidth)));
  });
  useLayoutEffect(() => { place(); });
  useEffect(() => { void bar.current?.scrollIntoView?.({ block: "nearest" }); }, []);
  return (
    <div ref={bar} role="group" aria-label="Marked on the slide" style={{ left, top: Math.max(Math.min(HEIGHT, box.y + box.height) * scale + 12, (box.y + box.height / 2) * scale + FINGER / 2 + 4) }}
      className="pointer-events-auto absolute flex max-w-full scroll-mb-2 gap-0.5 rounded-[10px] bg-popover p-[3px] text-[13px] text-popover-foreground shadow-lg ring-1 ring-foreground/12">
      {children}
    </div>
  );
}
