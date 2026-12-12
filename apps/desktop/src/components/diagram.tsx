import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CodeBlock } from "./code-block";
import { ZoomPan } from "./zoom-pan";
import { Annotate } from "./annotate";

// Mermaid computes contrast from hex values. App tokens may use oklch().
function palette() {
  const root = document.documentElement;
  const styles = getComputedStyle(root);
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  function color(token: string) {
    if (!ctx) return "#888888";
    ctx.fillStyle = styles.getPropertyValue("--" + token).trim();
    ctx.fillRect(0, 0, 1, 1);
    return "#" + Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  return {
    darkMode: root.classList.contains("dark"),
    background: color("background"),
    primaryColor: color("muted"),
    primaryTextColor: color("foreground"),
    primaryBorderColor: color("primary"),
    lineColor: color("muted-foreground"),
    textColor: color("foreground"),
    actorTextColor: color("foreground"),
    signalTextColor: color("foreground"),
    signalColor: color("foreground"),
    edgeLabelBackground: color("background"),
    fontFamily: "system-ui, sans-serif",
  };
}

// Initialization changes the global palette, so keep it together with its render.
let queue = Promise.resolve();
let serial = 0;
function draw(source: string, active: () => boolean, done: (svg: string) => void, failed: (message: string) => void) {
  queue = queue.then(async () => {
    const { default: mermaid } = await import("mermaid");
    if (!active()) return;
    mermaid.initialize({
      startOnLoad: false, securityLevel: "strict", theme: "base", themeVariables: palette(),
      htmlLabels: false, suppressErrorRendering: true,
    });
    const { svg } = await mermaid.render("diagram" + ++serial, source);
    if (active()) done(svg);
  }).catch((error: unknown) => {
    if (active()) failed(error instanceof Error ? error.message : String(error));
  });
}

type SvgPicker = (options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileSystemFileHandle>;

async function saveSvg(svg: string, src: string) {
  const pick = (window as Window & { showSaveFilePicker?: SvgPicker }).showSaveFilePicker;
  if (pick) {
    const file = await pick.call(window, { suggestedName: "diagram.svg", types: [{ description: "SVG", accept: { "image/svg+xml": [".svg"] } }] });
    const writer = await file.createWritable();
    await writer.write(svg);
    await writer.close();
  } else {
    const link = document.createElement("a");
    link.href = src;
    link.download = "diagram.svg";
    link.click();
  }
}

function DiagramViewer({ source, svg, src, onClose }: { source: string; svg: string; src: string; onClose(): void }) {
  const [status, setStatus] = useState("");
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
    function key(event: KeyboardEvent) {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) onClose();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return createPortal(
    <div role="dialog" aria-label="Diagram viewer" className="fixed inset-0 z-50 flex flex-col bg-stone-950/85 backdrop-blur-md">
      <div className="flex flex-wrap items-center justify-end gap-3 p-3 text-xs text-white [&_button]:rounded-full [&_button]:px-2 [&_button]:py-1.5 [&_button:hover]:bg-white/10">
        <span role="status">{status}</span>
        <button type="button" onClick={() => void navigator.clipboard.writeText(source).then(() => setStatus("Copied"), () => setStatus("Copy failed"))}>Copy source</button>
        <button type="button" onClick={() => void saveSvg(svg, src).catch((error) => { if (error.name !== "AbortError") setStatus("Save failed"); })}>Save as SVG</button>
        <Annotate src={src} diagram={svg} name="diagram.svg" onClose={onClose} />
        <button ref={close} type="button" onClick={onClose}>Close</button>
      </div>
      <div className="mx-4 mb-4 min-h-0 flex-1 overflow-hidden rounded-xl bg-background">
        <ZoomPan><img src={src} alt="Diagram" className="max-h-full max-w-full" /></ZoomPan>
      </div>
    </div>,
    document.body,
  );
}

export function Diagram({ source }: { source: string }) {
  const [result, setResult] = useState<{ source: string; svg?: string; error?: string }>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let generation = 0;
    function render() {
      const current = ++generation;
      draw(source, () => current === generation, (svg) => setResult({ source, svg }), (error) => setResult({ source, error }));
    }
    const observer = new MutationObserver(render);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
    render();
    return () => { generation++; observer.disconnect(); };
  }, [source]);
  if (result?.source !== source || !result.svg) {
    return (
      <div>
        <CodeBlock language="mermaid" code={source} />
        {result?.source === source && result.error && <p className="mt-1 whitespace-pre-wrap text-xs text-destructive">{result.error}</p>}
      </div>
    );
  }
  const src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(result.svg);
  return (
    <>
      <button type="button" aria-label="Open diagram" onClick={() => setOpen(true)} className="grid max-w-full cursor-zoom-in place-items-center rounded-xl border bg-background p-3 hover:border-primary">
        <img src={src} alt="Diagram" className="max-h-80 max-w-full" />
      </button>
      {open && <DiagramViewer source={source} svg={result.svg} src={src} onClose={() => setOpen(false)} />}
    </>
  );
}
