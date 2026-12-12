import { VisualCopy, VisualPin } from "./visual-pin";
import { IconCopy, IconDownload, IconX } from "@tabler/icons-react";
import { observeTheme } from "./visual-theme";
import { svgImage, savePng, imageCanvas } from "./svg-image";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
    primaryBorderColor: color("chart-3"),
    secondaryColor: color("background"),
    tertiaryColor: color("muted"),
    actorBkg: color("muted"),
    actorBorder: color("chart-3"),
    noteBkgColor: color("muted"),
    noteTextColor: color("foreground"),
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
      htmlLabels: false, suppressErrorRendering: true, look: "classic",
      flowchart: { padding: 8, rankSpacing: 32, nodeSpacing: 28 },
      themeCSS: ".node rect { rx: 7px; ry: 7px; }",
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

type Drawing = { svg: string; title: string; description?: string };
type DiagramProps = { source: string; language?: "mermaid" | "svg" };

function DiagramViewer({ source, language, drawing, src, onClose }: DiagramProps & {
  drawing: Drawing; src: string; onClose(): void;
}) {
  const [status, setStatus] = useState("");
  const modal = useRef<HTMLDialogElement>(null);
  const image = useRef<HTMLImageElement>(null);
  useLayoutEffect(() => {
    const element = modal.current!;
    element.showModal();
    return () => element.close();
  }, []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(source);
      setStatus("Copied");
    } catch {
      setStatus("Copy failed");
    }
  };
  const save = async () => {
    try {
      if (language === "svg") savePng(image.current!);
      else await saveSvg(drawing.svg, src);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setStatus("Save failed");
    }
  };
  return createPortal(
    <dialog ref={modal} aria-label="Diagram viewer" onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none flex-col bg-background p-0 text-foreground open:flex">
      <div className="flex flex-wrap items-center justify-end gap-1 border-b bg-muted/40 p-2 text-xs [&_button]:flex [&_button]:h-9 [&_button]:items-center [&_button]:gap-1.5 [&_button]:rounded-md [&_button]:px-2 [&_button:hover]:bg-muted [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-ring">
        <span className="mr-auto min-w-0 truncate px-2 text-sm font-medium max-sm:basis-full">{drawing.title}</span>
        <span role="status">{status}</span>
        <button type="button" onClick={copy} title="Copy source">
          <IconCopy aria-hidden className="size-4" /><span className="max-sm:sr-only">Copy source</span>
        </button>
        <button type="button" onClick={save} title={language === "svg" ? "Save as PNG" : "Save as SVG"}>
          <IconDownload aria-hidden className="size-4" /><span className="max-sm:sr-only">{language === "svg" ? "Save as PNG" : "Save as SVG"}</span>
        </button>
        <Annotate src={src} diagram={drawing.svg} name="diagram.svg" onClose={onClose} />
        <button type="button" onClick={onClose} title="Close"><IconX aria-hidden className="size-4" /><span className="max-sm:sr-only">Close</span></button>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <ZoomPan><img ref={image} src={src} alt={drawing.description || drawing.title} className="max-h-[85%] max-w-[95%]" /></ZoomPan>
      </div>
    </dialog>,
    document.body,
  );
}

export function Diagram({ source, language = "mermaid" }: DiagramProps) {
  const inlineImage = useRef<HTMLImageElement>(null);
  const [result, setResult] = useState<{ source: string; language: string; drawing?: Drawing; error?: string }>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let generation = 0;
    function render() {
      const current = ++generation;
      const fail = (error: string) => setResult({ source, language, error });
      if (language === "svg") {
        try {
          setResult({ source, language, drawing: svgImage(source) });
        } catch (error) {
          fail(error instanceof Error ? error.message : "Invalid SVG markup.");
        }
        return;
      }
      draw(source, () => current === generation, (svg) => setResult({
        source, language, drawing: { svg, title: source.match(/^\s*accTitle:\s*(.+)$/im)?.[1] || "Diagram" },
      }), fail);
    }
    const disconnect = observeTheme(render);
    render();
    return () => { generation++; disconnect(); };
  }, [source, language]);
  if (result?.source !== source || result.language !== language) {
    return <div role="status" className="grid min-h-32 place-items-center text-sm text-muted-foreground">Drawing diagram…</div>;
  }
  if (!result.drawing) {
    return (
      <div>
        <CodeBlock language={language} code={source} />
        <p role="status" className="mt-1 whitespace-pre-wrap text-xs text-destructive">{result.error}</p>
      </div>
    );
  }
  const { drawing } = result;
  const src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(drawing.svg);
  return (
    <>
      <VisualPin title={drawing.title}>{(pin) => (
        <div className="visual-inline relative min-w-0">
          <button type="button" aria-label="Open diagram" aria-description={[drawing.title, drawing.description].filter(Boolean).join(". ")} aria-haspopup="dialog" onClick={() => setOpen(true)}
            className="grid w-full min-w-0 cursor-zoom-in place-items-center py-1 focus-visible:outline-2 focus-visible:outline-ring">
            <span className="sr-only">{drawing.title}</span>
            <img ref={inlineImage} src={src} alt={drawing.description || drawing.title} className="max-h-96 min-w-0 max-w-full" />
          </button>
          <div className="visual-actions">
            <VisualCopy label="Copy image" copy={async () => {
              const canvas = imageCanvas(inlineImage.current!);
              const png = new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject()));
              await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
            }} />
            {pin}
          </div>
        </div>
      )}</VisualPin>
      {open && <DiagramViewer source={source} language={language} drawing={drawing} src={src} onClose={() => setOpen(false)} />}
    </>
  );
}
