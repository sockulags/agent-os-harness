import { IconMaximize, IconMinimize, IconX } from "@tabler/icons-react";
import { InViewer } from "./viewer-context";
import { useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { cn } from "@/lib/utils";

type Box = { x: number; y: number; width: number; height: number };

// Opened windows, newest last; only the newest answers Escape and arrow keys.
const stack: symbol[] = [];
let cascade = 0;

function viewport() {
  return { width: window.innerWidth || 1280, height: window.innerHeight || 800 };
}

function firstBox(): Box {
  const view = viewport();
  const width = Math.round(Math.min(1100, Math.max(360, view.width * 0.72)));
  const height = Math.round(Math.min(820, Math.max(260, view.height * 0.78)));
  const shift = (cascade++ % 5) * 28;
  return {
    x: Math.max(8, Math.round((view.width - width) / 2) + shift),
    y: Math.max(8, Math.round((view.height - height) / 2) + shift),
    width, height,
  };
}

// Keep the title bar reachable after a move.
function clamp(box: Box): Box {
  const view = viewport();
  return {
    ...box,
    x: Math.min(view.width - 96, Math.max(96 - box.width, box.x)),
    y: Math.min(view.height - 40, Math.max(0, box.y)),
  };
}

const canFloat = () => typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.showPopover === "function";

/** Is this window the newest open one? Keyboard shortcuts of older windows stay quiet. */
function useTopmost(active = true) {
  const id = useRef(Symbol("window"));
  useLayoutEffect(() => {
    if (!active) return;
    const me = id.current;
    stack.push(me);
    return () => { stack.splice(stack.indexOf(me), 1); };
  }, [active]);
  const check = useRef(() => stack.at(-1) === id.current && !document.querySelector("dialog:modal"));
  return check.current;
}

/**
 * A window inside the app window that the user can move by its title bar and resize from its corner.
 * It sits in the top layer without a backdrop, so the thread stays usable behind it.
 */
export function useFloatingWindow(active: boolean, onClose: () => void, onKey?: (event: KeyboardEvent) => void) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box>(firstBox);
  // A phone has room for one window, so there it takes the whole screen.
  const phone = viewport().width < 640;
  const [maximized, setMaximized] = useState(phone);
  const drag = useRef<{ x: number; y: number; box: Box; mode: "move" | "size" } | null>(null);
  const topmost = useTopmost(active);
  const close = useEffectEvent(onClose);
  const other = useEffectEvent((event: KeyboardEvent) => onKey?.(event));

  useLayoutEffect(() => {
    const element = ref.current;
    if (!active || !element || !canFloat()) return;
    if (!element.matches(":popover-open")) element.showPopover();
    return () => { if (element.matches(":popover-open")) element.hidePopover(); };
  }, [active]);
  useEffect(() => {
    if (!active) return;
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !topmost()) return;
      // The composer and annotation editor keep their own keyboard navigation.
      if (event.key === "Escape") return close();
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable], [role=textbox]")) return;
      other(event);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [active, topmost]);

  const start = (mode: "move" | "size") => (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || maximized) return;
    if (mode === "move" && (event.target as HTMLElement).closest("button, a, input, textarea, select")) return;
    // Capture keeps the drag going when the pointer runs ahead of the window.
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, box, mode };
    event.preventDefault();
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const from = drag.current;
    if (!from) return;
    const dx = event.clientX - from.x;
    const dy = event.clientY - from.y;
    setBox(from.mode === "move"
      ? clamp({ ...from.box, x: from.box.x + dx, y: from.box.y + dy })
      : { ...from.box, width: Math.max(320, from.box.width + dx), height: Math.max(200, from.box.height + dy) });
  };
  const end = () => { drag.current = null; };
  const shown = phone ? { x: 0, y: 0, ...viewport() } : maximized ? { x: 12, y: 12, width: viewport().width - 24, height: viewport().height - 24 } : box;

  return {
    ref,
    maximized,
    toggleMaximized: () => setMaximized((value) => !value),
    frame: {
      ref,
      role: "dialog",
      popover: canFloat() ? ("manual" as const) : undefined,
      style: { position: "fixed", left: shown.x, top: shown.y, width: shown.width, height: shown.height, margin: 0, right: "auto", bottom: "auto", zIndex: 50 } as const,
    },
    titleBar: {
      onPointerDown: start("move"), onPointerMove: move, onPointerUp: end, onLostPointerCapture: end,
      onDoubleClick: (event: React.MouseEvent) => {
        if (!(event.target as HTMLElement).closest("button")) setMaximized((value) => !value);
      },
    },
    grip: { onPointerDown: start("size"), onPointerMove: move, onPointerUp: end, onLostPointerCapture: end },
    topmost,
  };
}

export const windowClass = "flex flex-col overflow-hidden rounded-xl border bg-background p-0 text-foreground shadow-2xl ring-1 ring-black/5";
export const titleBarClass = "flex h-11 shrink-0 cursor-grab touch-none select-none items-center gap-1 border-b bg-muted/40 px-2 text-xs active:cursor-grabbing [&_button]:flex [&_button]:h-8 pointer-coarse:[&_button]:h-10 pointer-coarse:[&_button]:min-w-10 pointer-coarse:[&_button]:justify-center [&_button]:items-center [&_button]:gap-1.5 [&_button]:rounded-md [&_button]:px-2 [&_button:hover]:bg-muted [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-ring";

export function WindowButtons({ maximized, onMaximize, onClose }: { maximized: boolean; onMaximize(): void; onClose(): void }) {
  return (
    <>
      <button type="button" title={maximized ? "Restore" : "Maximize"} aria-label={maximized ? "Restore" : "Maximize"} onClick={onMaximize}>
        {maximized ? <IconMinimize aria-hidden className="size-4" /> : <IconMaximize aria-hidden className="size-4" />}
      </button>
      <button type="button" title="Close" aria-label="Close" onClick={onClose}><IconX aria-hidden className="size-4" /></button>
    </>
  );
}

export function ResizeGrip(props: ReturnType<typeof useFloatingWindow>["grip"]) {
  return (
    <div {...props} aria-hidden className="absolute right-0 bottom-0 size-4 cursor-nwse-resize touch-none">
      <svg viewBox="0 0 16 16" className="size-full text-muted-foreground/60"><path d="M14 6 6 14M14 10l-4 4" stroke="currentColor" strokeWidth="1.2" fill="none" /></svg>
    </div>
  );
}

/** A movable window for anything opened from the thread: pictures, diagrams, files. */
export function FloatingWindow({ label, title, actions, onClose, onKey, children, bodyClassName }: {
  label: string; title: ReactNode; actions?: ReactNode; onClose(): void; onKey?(event: KeyboardEvent): void; children: ReactNode; bodyClassName?: string;
}) {
  const native = useContext(InViewer);
  const win = useFloatingWindow(!native, onClose, onKey);
  useEffect(() => {
    if (!native || !onKey) return;
    const key = (event: KeyboardEvent) => {
      if (!event.defaultPrevented && !event.isComposing && !document.querySelector("dialog[open]")) onKey(event);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [native, onKey]);
  if (native) return (
    <section aria-label={label} className="flex h-full min-h-0 flex-col">
      <div className={cn(titleBarClass, "cursor-auto active:cursor-auto")}>
        <span className="mr-auto min-w-0 truncate px-2 text-sm font-medium">{title}</span>
        {actions}
      </div>
      <div className={cn("relative min-h-0 flex-1", bodyClassName)}>
        <InViewer.Provider value={false}>{children}</InViewer.Provider>
      </div>
    </section>
  );
  return createPortal(
    <div {...win.frame} aria-label={label} className={windowClass} onClick={(event) => event.stopPropagation()}>
      <div {...win.titleBar} className={titleBarClass}>
        <span className="mr-auto min-w-0 truncate px-2 text-sm font-medium">{title}</span>
        {actions}
        <WindowButtons maximized={win.maximized} onMaximize={win.toggleMaximized} onClose={onClose} />
      </div>
      <div className={cn("relative min-h-0 flex-1", bodyClassName)}>{children}</div>
      {!win.maximized && <ResizeGrip {...win.grip} />}
    </div>,
    document.body,
  );
}
