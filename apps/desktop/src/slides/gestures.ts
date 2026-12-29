import { useEffect, useEffectEvent, useRef, useState, type MouseEvent, type PointerEvent } from "react";

const HIDE_AFTER = 1800;
const SWIPE = 40;
const TAP = 12;

/** A click or a tap goes on, on the left third it goes back. A finger can swipe too. */
export function useMoves(move: (forward: boolean) => void, toggle: (x: number, y: number) => boolean) {
  const [busy, setBusy] = useState(true);
  const [moved, setMoved] = useState(0);
  const start = useRef<{ x: number; y: number } | null>(null);
  const finger = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => setBusy(false), HIDE_AFTER);
    return () => clearTimeout(timer);
  }, [moved]);
  // A film under the pointer comes first.
  const press = ({ clientX, clientY }: { clientX: number; clientY: number }) => { if (!toggle(clientX, clientY)) move(clientX >= window.innerWidth / 3); };
  const wake = () => { setBusy(true); setMoved((count) => count + 1); };
  return {
    /** The pointer was just used, so what it can press is shown. */
    busy,
    on: {
      onPointerMove: wake,
      onPointerDown: (event: PointerEvent) => {
        wake();
        finger.current = event.pointerType !== "mouse";
        const control = (event.target as Element).closest("button, [data-controls]");
        start.current = !finger.current || control || !event.isPrimary ? null : { x: event.clientX, y: event.clientY };
      },
      onPointerUp: (event: PointerEvent) => {
        if (!start.current || !event.isPrimary) return;
        const x = event.clientX - start.current.x;
        const y = event.clientY - start.current.y;
        start.current = null;
        if (Math.hypot(x, y) < TAP) press(event);
        else if (Math.abs(x) >= SWIPE && Math.abs(x) >= 1.5 * Math.abs(y)) move(x < 0);
      },
      onPointerCancel: () => { start.current = null; },
      onClick: (event: MouseEvent) => {
        // A finger is done when it lifts. Chromium gives no click for a tap that comes right after a swipe.
        if (!finger.current) press(event);
      },
    },
  };
}

/** The screen stays on while someone presents, where the system lets a page ask for that. */
export function useAwake() {
  const lock = useRef<WakeLockSentinel | null>(null);
  const ask = useEffectEvent(async () => {
    if (document.visibilityState !== "visible" || (lock.current && !lock.current.released)) return;
    // Low power mode can say no, and the presentation goes on without it.
    const got = await navigator.wakeLock?.request("screen").catch(() => null);
    if (got) lock.current = got;
  });
  useEffect(() => {
    let here = true;
    const again = () => void ask().then(() => { if (!here) void lock.current?.release(); });
    again();
    // The system lets go of it whenever the page is hidden.
    document.addEventListener("visibilitychange", again);
    return () => {
      here = false;
      document.removeEventListener("visibilitychange", again);
      void lock.current?.release().catch(() => undefined);
      lock.current = null;
    };
  }, []);
}
