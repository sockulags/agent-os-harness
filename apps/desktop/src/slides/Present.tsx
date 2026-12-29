import { useEffect, useEffectEvent, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconChevronLeft, IconChevronRight, IconX } from "@tabler/icons-react";

import { inTauri } from "@/host";
import { cn } from "@/lib/utils";
import { WIDTH, HEIGHT, type Deck } from "./deck";
import { SlideFrame } from "./SlideFrame";

const HIDE_AFTER = 1800;

async function fill(full: boolean) {
  if (inTauri()) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    return getCurrentWindow().setFullscreen(full);
  }
  if (full) await document.documentElement.requestFullscreen?.();
  else if (document.fullscreenElement) await document.exitFullscreen();
}

/** The slides alone, over the whole screen. */
export function Present({ deck, start, picture, close }: { deck: Deck; start(): number; picture(path: string): Promise<string>; close(at: number): void }) {
  const [at, setAt] = useState(start);
  const [busy, setBusy] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const count = deck.slides.length;
  const shown = Math.min(at, count - 1);
  const go = (to: number) => setAt(Math.max(0, Math.min(count - 1, to)));
  const leave = useEffectEvent(() => close(shown));
  useEffect(() => {
    const before = document.activeElement;
    stage.current?.focus();
    // Where the screen cannot be filled, the slides fill the window.
    void fill(true).catch(() => undefined);
    const left = () => { if (!document.fullscreenElement) leave(); };
    document.addEventListener("fullscreenchange", left);
    return () => {
      document.removeEventListener("fullscreenchange", left);
      void fill(false).catch(() => undefined);
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape") close(shown);
    else if (["ArrowRight", "ArrowDown", "PageDown", "Enter"].includes(event.key) || (event.key === " " && !event.shiftKey)) go(shown + 1);
    else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace", " "].includes(event.key)) go(shown - 1);
    else if (event.key === "Home") go(0);
    else if (event.key === "End") go(count - 1);
    else return;
    event.preventDefault();
    event.stopPropagation();
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listen, true);
    return () => window.removeEventListener("keydown", listen, true);
  }, []);
  const [moved, setMoved] = useState(0);
  useEffect(() => {
    if (!moved) return;
    const timer = setTimeout(() => setBusy(false), HIDE_AFTER);
    return () => clearTimeout(timer);
  }, [moved]);
  const button = "grid size-10 place-items-center rounded-full hover:bg-white/15 disabled:opacity-30";
  return createPortal(
    <div ref={stage} role="dialog" aria-modal aria-label="Presentation" tabIndex={-1}
      className={cn("fixed inset-0 z-[100] grid place-items-center bg-black outline-none", !busy && "cursor-none")}
      onPointerMove={() => { setBusy(true); setMoved((count) => count + 1); }}
      onClick={(event) => go(shown + (event.clientX < window.innerWidth / 3 ? -1 : 1))}>
      <div style={{ width: `min(100vw, calc(100vh * ${WIDTH / HEIGHT}))` }}>
        <SlideFrame key={shown} deck={deck} index={shown} picture={picture} />
      </div>
      <div onClick={(event) => event.stopPropagation()}
        className={cn("absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/75 px-1.5 py-1 text-sm text-white ring-1 ring-white/20", !busy && "pointer-events-none opacity-0 focus-within:pointer-events-auto focus-within:opacity-100")}>
        <button type="button" className={button} aria-label="Previous slide" disabled={shown === 0} onClick={() => go(shown - 1)}><IconChevronLeft className="size-5" /></button>
        <span className="min-w-14 text-center tabular-nums">{shown + 1} of {count}</span>
        <button type="button" className={button} aria-label="Next slide" disabled={shown === count - 1} onClick={() => go(shown + 1)}><IconChevronRight className="size-5" /></button>
        <button type="button" className={button} aria-label="Stop presenting" title="Stop (Esc)" onClick={() => close(shown)}><IconX className="size-5" /></button>
      </div>
    </div>, document.body);
}
