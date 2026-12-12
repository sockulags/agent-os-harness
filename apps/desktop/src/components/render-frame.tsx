import { IconMaximize, IconX } from "@tabler/icons-react";
import { createContext, useContext, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

interface RenderActions {
  thread: string;
  maxHeight: number;
  src(id: string): string;
  log(id: string, lines: string[]): void;
}

export const RenderContext = createContext<RenderActions>({
  thread: "",
  maxHeight: 0,
  src: () => "about:blank",
  log: () => undefined,
});

const tokens = [
  "--background", "--foreground", "--muted", "--muted-foreground", "--border", "--primary",
  "--chart-1", "--chart-2", "--chart-3", "--chart-4", "--chart-5", "--chart-6",
  "--font-sans", "--font-heading", "--font-mono", "--radius",
];

function sendTheme(frame: HTMLIFrameElement) {
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const variables = Object.fromEntries(tokens.map((key) => [key, css.getPropertyValue(key).trim()]));
  // A sandbox without allow-same-origin has an opaque origin.
  frame.contentWindow?.postMessage({ type: "theme", variables, dark: root.classList.contains("dark") }, "*");
}

type Props = { id: string; title: string } & (
  | { height: number; full?: false }
  | { full: true; onClose(): void }
);

export function RenderFrame(props: Props) {
  const { id, title } = props;
  const { maxHeight, src, log } = useContext(RenderContext);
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
    const receive = ({ source, data }: MessageEvent) => {
      if (!source || source !== element.contentWindow) return;
      if (data?.type === "ready") theme();
      if (data?.type === "escape") escape();
      if (data?.type === "height" && Number.isFinite(data.height)) setHeight(Math.ceil(data.height));
      if (data?.type === "error" && typeof data.message === "string" && errors.size < 10) {
        const message = data.message.trim().slice(0, 512);
        if (!message || errors.has(message)) return;
        errors.add(message);
        report(message);
      }
    };
    const observer = new MutationObserver(theme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    window.addEventListener("message", receive);
    return () => {
      observer.disconnect();
      window.removeEventListener("message", receive);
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
      className="block h-full min-h-0 w-full border-0"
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
    <dialog
      ref={dialog}
      open
      aria-label={title}
      data-kind="render"
      className={expanded
        ? "fixed inset-0 m-0 flex h-dvh max-h-none w-screen max-w-none flex-col bg-background p-0 text-foreground"
        : "static m-0 flex w-full flex-col overflow-hidden rounded-xl border bg-background p-0 text-foreground"}
      onCancel={(event) => { event.preventDefault(); close(); }}
    >
      <div className="flex shrink-0 items-center gap-3 border-b px-4 py-2 text-sm">
        <span className="min-w-0 truncate font-medium">{title}</span>
        <button type="button" className="ml-auto flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" onClick={expanded ? close : expand}>
          {expanded ? <><IconX className="size-4" /> Close</> : <><IconMaximize className="size-4" /> Open full window</>}
        </button>
      </div>
      {iframe}
    </dialog>
  );
}
