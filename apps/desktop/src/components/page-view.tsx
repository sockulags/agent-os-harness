import { useEffect, useState, type RefObject } from "react";
import { VisualCopy } from "./visual-pin";

let next = 0;

/** Asks the page's own bridge for a PNG of what it shows. The sandbox keeps the page opaque to us. */
export function snapshot(frame: HTMLIFrameElement | null, timeout = 15000): Promise<Blob> {
  const target = frame?.contentWindow;
  if (!target) return Promise.reject(new Error("The visual is not loaded."));
  const id = "snapshot-" + ++next;
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => finish(new Error("The visual did not answer.")), timeout);
    function receive({ source, data }: MessageEvent) {
      if (source !== target || data?.type !== "snapshot" || data.id !== id) return;
      if (data.png instanceof Blob) finish(null, data.png);
      else finish(new Error(typeof data.error === "string" ? data.error : "The visual sent no image."));
    }
    function finish(error: Error | null, png?: Blob) {
      window.clearTimeout(timer);
      window.removeEventListener("message", receive);
      if (error) reject(error);
      else resolve(png!);
    }
    window.addEventListener("message", receive);
    target.postMessage({ type: "snapshot", id }, "*");
  });
}

/** The promise goes into the clipboard item, so the click still counts as the user's gesture. */
export async function copyPageImage(frame: HTMLIFrameElement | null) {
  await navigator.clipboard.write([new ClipboardItem({ "image/png": snapshot(frame) })]);
}

type Action = "in" | "out" | "reset" | "fit";

/** Zoom and copy for a page in its own window. The page scales itself; this only sends commands. */
export function PageControls({ frame }: { frame: RefObject<HTMLIFrameElement | null> }) {
  const [zoom, setZoom] = useState(1);
  const send = (action: Action) => frame.current?.contentWindow?.postMessage({ type: "view", action }, "*");
  useEffect(() => {
    const receive = ({ source, data }: MessageEvent) => {
      if (!source || source !== frame.current?.contentWindow) return;
      if (data?.type === "zoom" && Number.isFinite(data.zoom)) setZoom(data.zoom);
    };
    // The same shortcuts as inside the page, for when the focus is on Harness's own controls.
    const key = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.defaultPrevented) return;
      const action = ({ "+": "in", "=": "in", "-": "out", "0": "reset" } as const)[event.key as "+"];
      if (!action) return;
      event.preventDefault();
      send(action);
    };
    window.addEventListener("message", receive);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("message", receive);
      window.removeEventListener("keydown", key);
    };
  });
  return (
    <div role="toolbar" aria-label="Page view" className="absolute inset-x-0 bottom-3 mx-auto flex w-fit items-center rounded-full bg-black/80 text-sm text-white shadow [&_button]:px-3 [&_button]:py-1.5 [&_button]:rounded-full [&_button:hover]:bg-white/15 [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-ring">
      <button type="button" aria-label="Zoom out" title="Zoom out (Ctrl −)" onClick={() => send("out")}>−</button>
      <button type="button" aria-label="Reset zoom" title="Actual size (Ctrl 0)" className="min-w-16 tabular-nums" onClick={() => send("reset")}>{Math.round(zoom * 100)}%</button>
      <button type="button" aria-label="Zoom in" title="Zoom in (Ctrl +)" onClick={() => send("in")}>+</button>
      <button type="button" aria-label="Fit" title="Show the whole page" onClick={() => send("fit")}>Fit</button>
      <VisualCopy label="Copy image" copy={() => copyPageImage(frame.current)} />
    </div>
  );
}