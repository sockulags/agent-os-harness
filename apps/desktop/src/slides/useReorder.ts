import { useEffect, useEffectEvent, useRef, useState, type PointerEvent, type RefObject } from "react";

/** A mouse drags at once. A finger holds still first, since it scrolls when it moves. */
const MOVED = 5;
const HOLD = 280;
const EDGE = 56;

interface Drag { from: number; to: number; tile: HTMLElement; pointer: number; startX: number; startY: number; x: number; y: number }

/** Drags the tiles of a grid to another place, with a mouse or a finger. */
export function useReorder(grid: RefObject<HTMLElement | null>, scroller: RefObject<HTMLElement | null>, order: ((from: number, to: number) => void) | undefined) {
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const now = useRef<Drag | null>(null);
  const waiting = useRef<{ timer: ReturnType<typeof setTimeout> | undefined; begin(): void; x: number; y: number; pointer: number; touch: boolean } | null>(null);
  const dragged = useRef(false);

  const inGrid = (x: number, y: number) => {
    const box = grid.current!.getBoundingClientRect();
    return { x: x - box.left, y: y - box.top };
  };
  const forget = () => { clearTimeout(waiting.current?.timer); waiting.current = null; };
  /** Follows the pointer, also when the grid scrolls under it. */
  const place = () => {
    const drag = now.current;
    if (!drag || !grid.current) return;
    const at = inGrid(drag.x, drag.y);
    drag.tile.style.transform = `translate(${at.x - drag.startX}px, ${at.y - drag.startY}px)`;
    let nearest = { distance: Infinity, gap: drag.from };
    [...grid.current.children].forEach((child, index) => {
      const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = child as HTMLElement;
      const x = at.x - (offsetLeft + offsetWidth / 2);
      const y = at.y - (offsetTop + offsetHeight / 2);
      // A row counts for more than a place in it, so that the drop stays on the line under the pointer.
      const distance = Math.hypot(x, 3 * y);
      if (distance < nearest.distance) nearest = { distance, gap: x < 0 ? index : index + 1 };
    });
    const to = nearest.gap > drag.from ? nearest.gap - 1 : nearest.gap;
    if (to === drag.to) return;
    drag.to = to;
    setDrag({ from: drag.from, to });
  };
  const end = (keep: boolean) => {
    forget();
    const drag = now.current;
    if (!drag) return;
    now.current = null;
    drag.tile.style.transform = "";
    setDrag(null);
    if (keep && drag.to !== drag.from) order?.(drag.from, drag.to);
  };
  const cancel = useEffectEvent(() => end(false));
  const follow = useEffectEvent(place);

  const active = drag !== null;
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const scroll = () => {
      const box = scroller.current?.getBoundingClientRect();
      const y = now.current?.y ?? 0;
      const speed = !box ? 0 : y < box.top + EDGE ? y - box.top - EDGE : y > box.bottom - EDGE ? y - box.bottom + EDGE : 0;
      if (speed) {
        scroller.current!.scrollTop += Math.max(-EDGE, Math.min(EDGE, speed)) / 4;
        follow();
      }
      frame = requestAnimationFrame(scroll);
    };
    frame = requestAnimationFrame(scroll);
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel();
    };
    window.addEventListener("keydown", key, true);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("keydown", key, true); };
  }, [active, scroller]);
  useEffect(() => {
    const node = grid.current;
    // React listens passively, and then the page scrolls away under the finger.
    const hold = (event: TouchEvent) => { if (now.current) event.preventDefault(); };
    node?.addEventListener("touchmove", hold, { passive: false });
    return () => { node?.removeEventListener("touchmove", hold); cancel(); };
  }, [grid]);

  return {
    drag,
    /** Whether the click that follows is the end of a drag. */
    ended: () => { const was = dragged.current; dragged.current = false; return was; },
    on: (index: number) => order ? {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        dragged.current = false;
        if (event.button !== 0 || !event.isPrimary) return;
        const { currentTarget: handle, clientX: x, clientY: y, pointerId: pointer } = event;
        const tile = handle.closest("li")!;
        const start = inGrid(x, y);
        const begin = () => {
          forget();
          dragged.current = true;
          handle.setPointerCapture(pointer);
          now.current = { from: index, to: index, tile, pointer, startX: start.x, startY: start.y, x, y };
          setDrag({ from: index, to: index });
        };
        const touch = event.pointerType === "touch";
        forget();
        waiting.current = { begin, x, y, pointer, touch, timer: touch ? setTimeout(begin, HOLD) : undefined };
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        const wait = waiting.current;
        if (wait?.pointer === event.pointerId && Math.hypot(event.clientX - wait.x, event.clientY - wait.y) > MOVED) {
          if (wait.touch) forget();
          else wait.begin();
        }
        if (now.current?.pointer !== event.pointerId) return;
        now.current.x = event.clientX;
        now.current.y = event.clientY;
        place();
      },
      onPointerUp: () => end(true),
      onPointerCancel: () => end(false),
      onContextMenu: (event: React.MouseEvent) => { if (now.current || waiting.current?.touch) event.preventDefault(); },
    } : {},
  };
}
