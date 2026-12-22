import { IconCopy, IconCheck, IconAlertCircle, IconPin, IconPinnedOff } from "@tabler/icons-react";
import { createContext, useContext, useEffect, useState, useEffectEvent, useId, useLayoutEffect, useRef, type ReactNode } from "react";

export const VisualPinContext = createContext<{
  pinned: string | null;
  pin(id: string | null): void;
  panel: HTMLElement | null;
} | null>(null);

export function VisualPin({ title, children }: { title: string; children(control: ReactNode): ReactNode }) {
  const context = useContext(VisualPinContext);
  const id = useId();
  const pinned = context?.pinned === id;
  const panel = pinned ? context.panel : null;
  const anchor = useRef<HTMLDivElement>(null);
  const visual = useRef<HTMLDivElement>(null);
  const release = useEffectEvent(() => {
    if (pinned) context.pin(null);
  });
  useLayoutEffect(() => () => release(), []);
  useLayoutEffect(() => {
    if (!panel) return;
    const element = visual.current!;
    const content = element.firstElementChild!;
    // Reparenting an iframe reloads the document and loses its live state.
    const align = () => {
      const { left, top, width } = panel.getBoundingClientRect();
      Object.assign(element.style, {
        left: left + "px", top: top + "px", width: width + "px",
      });
      if (!content.matches(":modal")) {
        panel.style.setProperty("--visual-height", Math.ceil(content.getBoundingClientRect().height) + "px");
      }
      element.style.maxHeight = panel.getBoundingClientRect().height + "px";
    };
    align();
    let update = 0;
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => {
      if (!anchor.current?.getClientRects().length) return release();
      cancelAnimationFrame(update);
      update = requestAnimationFrame(align);
    }) : null;
    observer?.observe(panel);
    observer?.observe(content);
    observer?.observe(anchor.current!);
    window.addEventListener("resize", align);
    return () => {
      observer?.disconnect();
      cancelAnimationFrame(update);
      window.removeEventListener("resize", align);
      panel.style.removeProperty("--visual-height");
      element.removeAttribute("style");
    };
  }, [panel]);

  const label = pinned ? "Unpin visual" : "Pin visual";
  const hint = pinned ? "Return the visual to its place in the thread" : "Pin visual: keep it in view while you scroll and write";
  const control = context && (
    <button type="button" aria-label={label} title={hint} onClick={() => context.pin(pinned ? null : id)}
      className="grid size-8 shrink-0 place-items-center rounded-md text-foreground/75 hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
      {pinned ? <IconPinnedOff aria-hidden className="size-4" /> : <IconPin aria-hidden className="size-4" />}
    </button>
  );
  return (
    <div ref={anchor} className="min-w-0">
      {panel && (
        <button type="button" onClick={() => context?.pin(null)} title="Return visual to thread"
          className="flex w-full items-center gap-2 rounded-xl border bg-muted/40 px-3 py-2 text-sm hover:bg-muted">
          <IconPin aria-hidden className="size-4 shrink-0" />
          <span className="truncate">{title}</span>
          <span className="ml-auto shrink-0 text-xs text-foreground/75">Return to thread</span>
        </button>
      )}
      <div ref={visual} data-pinned-visual={panel ? "" : undefined}
        className={panel ? "fixed z-10 overflow-auto" : "min-w-0"}>
        {children(control)}
      </div>
    </div>
  );
}

export function VisualCopy({ label, copy }: { label: string; copy(): Promise<void> }) {
  const [result, setResult] = useState("");
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(""), 2000);
    return () => window.clearTimeout(timer);
  }, [result]);
  const Icon = !result ? IconCopy : result === "Copied" ? IconCheck : IconAlertCircle;
  return (
    <button type="button" aria-label={result || label} title={result || label}
      onClick={async () => {
        try {
          await copy();
          setResult("Copied");
        } catch { setResult("Copy failed"); }
      }}>
      <Icon aria-hidden className="size-4" />
      <span className="sr-only" role="status">{result}</span>
    </button>
  );
}
