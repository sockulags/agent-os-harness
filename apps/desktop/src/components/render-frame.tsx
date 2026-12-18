import outfit from "@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2?inline";
import { useViewer } from "./viewer-context";
import { VisualCopy, VisualPin } from "./visual-pin";
import { observeTheme, visualTheme } from "./visual-theme";
import { IconMaximize } from "@tabler/icons-react";
import { createContext, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { ResizeGrip, titleBarClass, useFloatingWindow, WindowButtons, windowClass } from "./floating-window";

interface RenderActions {
  thread: string;
  maxHeight: number;
  src(id: string): string;
  source?(thread: string, id: string): Promise<string>;
  log(id: string, lines: string[]): void;
}

export const RenderContext = createContext<RenderActions>({
  thread: "",
  maxHeight: 0,
  src: () => "about:blank",
  log: () => undefined,
});

export function sendTheme(frame: HTMLIFrameElement) {
  // A sandbox without allow-same-origin has an opaque origin.
  frame.contentWindow?.postMessage({ type: "theme", ...visualTheme(), outfit }, "*");
}

type Props = { id: string; title: string } & (
  | { height: number; full?: false }
  | { full: true; onClose(): void }
);

export function RenderFrame(props: Props) {
  const { id, title } = props;
  const openViewer = useViewer();
  const { maxHeight, src, log, source, thread } = useContext(RenderContext);
  const frame = useRef<HTMLIFrameElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [unfolded, setUnfolded] = useState(false);
  const [height, setHeight] = useState(props.full ? maxHeight : props.height);
  const close = () => {
    if (props.full) return props.onClose();
    setExpanded(false);
  };
  const win = useFloatingWindow(expanded, close);
  const escape = useEffectEvent(() => { if (props.full || win.topmost()) close(); });
  const report = useEffectEvent((message: string) => log(id, [message]));
  // Inline, the page fits the thread's width and grows to its own height: no scrollbars inside.
  const inline = !props.full && !expanded;
  const sendMode = useEffectEvent(() => frame.current?.contentWindow?.postMessage({ type: "mode", inline }, "*"));

  useLayoutEffect(() => {
    const element = frame.current!;
    const errors = new Set<string>();
    const theme = () => {
      if (!element.hasAttribute("data-standalone")) sendTheme(element);
      sendMode();
    };
    // Leaving an opaque iframe does not always dispatch pointerleave in WebView2.
    const clearHover = () => element.closest("[data-kind=render]")?.removeAttribute("data-frame-hover");
    const receive = ({ source, data }: MessageEvent) => {
      if (!source || source !== element.contentWindow) return;
      if (data?.type === "ready") {
        element.toggleAttribute("data-standalone", data.standalone === true);
        theme();
      }
      if (data?.type === "hover") {
        clearHover();
        if (data.active === true) {
          document.querySelector("[data-frame-hover]")?.removeAttribute("data-frame-hover");
          element.closest("[data-kind=render]")?.setAttribute("data-frame-hover", "");
          window.addEventListener("pointermove", clearHover, { once: true });
        }
      }
      if (data?.type === "escape") escape();
      if (data?.type === "height" && Number.isFinite(data.height)) setHeight(Math.ceil(data.height));
      if (data?.type === "error" && typeof data.message === "string" && errors.size < 10) {
        const message = data.message.trim().slice(0, 512);
        if (!message || errors.has(message)) return;
        errors.add(message);
        report(message);
      }
    };
    const disconnect = observeTheme(theme);
    window.addEventListener("message", receive);
    return () => {
      disconnect();
      window.removeEventListener("message", receive);
      window.removeEventListener("pointermove", clearHover);
    };
  }, [id]);
  useEffect(() => { sendMode(); }, [inline]);

  const full = Math.max(80, height);
  const folded = inline && !unfolded && full > maxHeight;
  const iframe = (
    <iframe
      ref={frame}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      scrolling={inline ? "no" : undefined}
      title={title}
      src={src(id)}
      onLoad={(event) => {
        if (!event.currentTarget.hasAttribute("data-standalone")) sendTheme(event.currentTarget);
        sendMode();
      }}
      className="block h-full min-h-0 w-full border-0 scheme-light dark:scheme-dark data-standalone:bg-white data-standalone:scheme-light-dark!"
      style={inline ? { height: full } : undefined}
    />
  );
  if (props.full) return iframe;

  // Only the browser fallback expands in place. A native window has its own document.
  return (
    <VisualPin title={title}>{(pin) => (
      <div
        {...(expanded ? win.frame : { ref: win.ref })}
        aria-label={title}
        data-kind="render"
        className={expanded ? windowClass : "visual-inline relative flex w-full min-w-0 flex-col text-foreground"}
      >
        {expanded ? (
          <div {...win.titleBar} className={titleBarClass}>
            <span className="mr-auto min-w-0 truncate px-2 text-sm font-medium">{title}</span>
            <WindowButtons maximized={win.maximized} onMaximize={win.toggleMaximized} onClose={close} />
          </div>
        ) : (
          <div className="visual-actions">
            {source && <VisualCopy label="Copy HTML" copy={async () => {
              const markup = await source(thread, id);
              await navigator.clipboard.writeText(markup);
            }} />}
            {pin}
            <button type="button" title="Open in a window" className="flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring" onClick={() => openViewer(title, { type: "page", id }, () => setExpanded(true))}>
              <IconMaximize aria-hidden className="size-4" /><span className="sr-only">Open in a window</span>
            </button>
          </div>
        )}
        {!expanded && <p className="mb-2 text-[15px] font-semibold leading-relaxed">{title}</p>}
        <div className={expanded ? "min-h-0 flex-1 p-4" : "relative overflow-hidden"} style={folded ? { height: maxHeight } : undefined}>
          {iframe}
          {folded && (
            <div className="absolute inset-x-0 bottom-0 flex h-24 items-end justify-center bg-gradient-to-b from-transparent to-background pb-2">
              <button type="button" className="rounded-full border bg-background px-3 py-1 text-xs shadow-sm hover:bg-muted" onClick={() => setUnfolded(true)}>Show all</button>
            </div>
          )}
        </div>
        {expanded && !win.maximized && <ResizeGrip {...win.grip} />}
      </div>
    )}</VisualPin>
  );
}
