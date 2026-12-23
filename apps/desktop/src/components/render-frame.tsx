import outfit from "@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2?inline";
import { useViewer } from "./viewer-context";
import { VisualCopy, VisualPin } from "./visual-pin";
import { copyPageImage, PageControls } from "./page-view";
import { drawnHeight, rememberHeight } from "@/lib/drawnHeights";
import { observeTheme, visualTheme } from "./visual-theme";
import { IconMaximize } from "@tabler/icons-react";
import { createContext, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { ResizeGrip, titleBarClass, useFloatingWindow, WindowButtons, windowClass } from "./floating-window";

interface RenderActions {
  thread: string;
  maxHeight: number;
  src(id: string): string;
}

export const RenderContext = createContext<RenderActions>({
  thread: "",
  maxHeight: 0,
  src: () => "about:blank",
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
  const alone = Boolean(props.full);
  const openViewer = useViewer();
  const { maxHeight, src } = useContext(RenderContext);
  const frame = useRef<HTMLIFrameElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [unfolded, setUnfolded] = useState(false);
  const [height, setHeight] = useState(props.full ? maxHeight : drawnHeight(id) ?? props.height);
  const close = () => {
    if (props.full) return props.onClose();
    setExpanded(false);
  };
  const win = useFloatingWindow(expanded, close);
  const escape = useEffectEvent(() => { if (props.full || win.topmost()) close(); });
  // Inline, the page fits the thread's width and grows to its own height: no scrollbars inside.
  const inline = !props.full && !expanded;
  const postMode = () => frame.current?.contentWindow?.postMessage({ type: "mode", inline }, "*");
  const sendMode = useEffectEvent(postMode);

  useLayoutEffect(() => {
    const element = frame.current!;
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
      if (data?.type === "height" && Number.isFinite(data.height)) {
        const measured = Math.ceil(data.height);
        setHeight(measured);
        if (!alone) rememberHeight(id, measured);
      }
    };
    const disconnect = observeTheme(theme);
    window.addEventListener("message", receive);
    return () => {
      disconnect();
      window.removeEventListener("message", receive);
      window.removeEventListener("pointermove", clearHover);
    };
  }, [id, alone]);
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
        postMode();
      }}
      className="block h-full min-h-0 w-full border-0 scheme-light dark:scheme-dark data-standalone:bg-white data-standalone:scheme-light-dark!"
      style={inline ? { height: full } : undefined}
    />
  );
  if (props.full) return (
    <div className="relative min-h-0 w-full flex-1">
      {iframe}
      <PageControls frame={frame} />
    </div>
  );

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
            <VisualCopy label="Copy image" copy={() => copyPageImage(frame.current)} />

            {pin}
            <button type="button" title="Open in a window" className="flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring" onClick={() => openViewer(title, { type: "page", id }, () => setExpanded(true))}>
              <IconMaximize aria-hidden className="size-4" /><span className="sr-only">Open in a window</span>
            </button>
          </div>
        )}
        {!expanded && <p className="mb-2 text-[0.9375rem] font-semibold leading-relaxed">{title}</p>}
        <div className={expanded ? "relative min-h-0 flex-1 p-4" : "relative overflow-hidden"} style={folded ? { height: maxHeight } : undefined}>
          {iframe}
          {expanded && <PageControls frame={frame} />}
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
