import outfit from "@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2?inline";
import { VisualCopy, VisualPin } from "./visual-pin";
import { observeTheme, visualTheme } from "./visual-theme";
import { IconMaximize, IconX } from "@tabler/icons-react";
import { createContext, useContext, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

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

function sendTheme(frame: HTMLIFrameElement) {
  // A sandbox without allow-same-origin has an opaque origin.
  frame.contentWindow?.postMessage({ type: "theme", ...visualTheme(), outfit }, "*");
}

type Props = { id: string; title: string } & (
  | { height: number; full?: false }
  | { full: true; onClose(): void }
);

export function RenderFrame(props: Props) {
  const { id, title } = props;
  const { maxHeight, src, log, source, thread } = useContext(RenderContext);
  const frame = useRef<HTMLIFrameElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [height, setHeight] = useState(props.full ? maxHeight : props.height);
  const close = () => {
    if (props.full) return props.onClose();
    if (!expanded || !dialog.current) return;
    dialog.current.close();
    dialog.current.open = true;
    setExpanded(false);
  };
  const escape = useEffectEvent(close);
  const report = useEffectEvent((message: string) => log(id, [message]));

  useLayoutEffect(() => {
    const element = frame.current!;
    const errors = new Set<string>();
    const theme = () => sendTheme(element);
    // Leaving an opaque iframe does not always dispatch pointerleave in WebView2.
    const clearHover = () => element.parentElement?.removeAttribute("data-frame-hover");
    const receive = ({ source, data }: MessageEvent) => {
      if (!source || source !== element.contentWindow) return;
      if (data?.type === "ready") theme();
      if (data?.type === "hover") {
        clearHover();
        if (data.active === true) {
          document.querySelector("[data-frame-hover]")?.removeAttribute("data-frame-hover");
          element.parentElement?.setAttribute("data-frame-hover", "");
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

  const iframe = (
    <iframe
      ref={frame}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      title={title}
      src={src(id)}
      onLoad={(event) => sendTheme(event.currentTarget)}
      className="block h-full min-h-0 w-full border-0 scheme-light dark:scheme-dark"
      style={props.full || expanded ? undefined : { height: Math.min(maxHeight, Math.max(80, height)) }}
    />
  );
  if (props.full) return iframe;

  // Promote the existing frame to the top layer without rerunning the page or losing its state.
  const expand = () => {
    const element = dialog.current!;
    element.open = false;
    element.showModal();
    setExpanded(true);
  };
  return (
    <VisualPin title={title}>{(pin) => (
      <dialog
        ref={dialog}
        open
        aria-label={title}
        data-kind="render"
        className={expanded
          ? "fixed inset-0 m-0 flex h-dvh max-h-none w-screen max-w-none flex-col bg-background p-0 text-foreground"
          : "visual-inline relative inset-auto m-0 flex w-full min-w-0 flex-col overflow-visible border-0 bg-transparent p-0 text-foreground"}
        onCancel={(event) => { event.preventDefault(); close(); }}
      >
        <div className={expanded ? "flex shrink-0 items-center gap-2 px-4 py-2" : "visual-actions"}>
          {expanded && <span className="mr-auto min-w-0 truncate text-sm font-medium">{title}</span>}
          {source && !expanded && <VisualCopy label="Copy HTML" copy={async () => {
            const markup = await source(thread, id);
            await navigator.clipboard.writeText(markup);
          }} />}
          {!expanded && pin}
          <button type="button" title={expanded ? "Close" : "Open full window"} className="flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring" onClick={expanded ? close : expand}>
            {expanded ? <><IconX aria-hidden className="size-4" /> Close</> : <><IconMaximize aria-hidden className="size-4" /><span className="sr-only">Open full window</span></>}
          </button>
        </div>
        {!expanded && <p className="mb-2 text-[15px] font-semibold leading-relaxed">{title}</p>}
        {iframe}
      </dialog>
    )}</VisualPin>
  );
}
