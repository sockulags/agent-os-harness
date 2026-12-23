import { drawnHeight, rememberHeight, sourceId } from "@/lib/drawnHeights";
import { cn, message } from "@/lib/utils";
import { VisualCopy, VisualPin } from "./visual-pin";
import { IconCopy, IconDownload } from "@tabler/icons-react";
import outfit from "@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2?inline";
import { observeTheme } from "./visual-theme";
import { svgImage, savePng, imageCanvas } from "./svg-image";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CodeBlock } from "./code-block";
import { ZoomPan } from "./zoom-pan";
import { Annotate } from "./annotate";
import { useViewer } from "./viewer-context";
import { FloatingWindow } from "./floating-window";
import { parseDiagram } from "./diagram-spec";
import { layoutDiagram } from "./diagram-layout";
import { canvasMeasure, diagramSvg, fontsReady } from "./diagram-svg";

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
    fontSize: "15px",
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
      flowchart: { padding: 10, rankSpacing: 40, nodeSpacing: 32, wrappingWidth: 240, useMaxWidth: false },
      sequence: { useMaxWidth: false }, state: { useMaxWidth: false }, er: { useMaxWidth: false },
      themeCSS: ".node rect { rx: 7px; ry: 7px; }",
    });
    const { svg } = await mermaid.render("diagram" + ++serial, source);
    if (active()) done(svg);
  }).catch((error: unknown) => {
    if (active()) failed(message(error));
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

type Drawing = { svg: string; title: string; description?: string; width: number; height: number };
type DiagramProps = { source: string; language?: "mermaid" | "svg" | "diagram" };

// The drawing's own size in CSS pixels, from its width and height or its viewBox.
function naturalSize(svg: string) {
  const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
  const box = root.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
  const read = (name: "width" | "height", at: number) => {
    const value = root.getAttribute(name);
    const number = value && /^[\d.]+(px)?$/.test(value.trim()) ? parseFloat(value) : NaN;
    return Number.isFinite(number) && number > 0 ? number : box?.[at] && box[at] > 0 ? box[at] : 0;
  };
  return { width: read("width", 2), height: read("height", 3) };
}

// Give the SVG a fixed size so an <img> shows it at its natural size rather than 100% of nothing.
function sized(svg: string) {
  const { width, height } = naturalSize(svg);
  if (!width || !height) return { svg, width: 0, height: 0 };
  const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
  root.setAttribute("width", String(width));
  root.setAttribute("height", String(height));
  root.style.removeProperty("max-width");
  return { svg: new XMLSerializer().serializeToString(root), width, height };
}

function DiagramViewer({ source, language, drawing, src, onClose }: DiagramProps & {
  drawing: Drawing; src: string; onClose(): void;
}) {
  const [status, setStatus] = useState("");
  const image = useRef<HTMLImageElement>(null);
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
  const size = drawing.width && drawing.height ? { width: drawing.width, height: drawing.height } : undefined;
  return (
    <FloatingWindow label="Diagram viewer" title={drawing.title} onClose={onClose} actions={<>
      <span role="status">{status}</span>
      <button type="button" onClick={copy} title="Copy source">
        <IconCopy aria-hidden className="size-4" /><span className="max-sm:sr-only">Copy source</span>
      </button>
      <button type="button" onClick={save} title={language === "svg" ? "Save as PNG" : "Save as SVG"}>
        <IconDownload aria-hidden className="size-4" /><span className="max-sm:sr-only">{language === "svg" ? "Save as PNG" : "Save as SVG"}</span>
      </button>
      <Annotate src={src} diagram={drawing.svg} name="diagram.svg" onClose={onClose} />
    </>}>
      <ZoomPan size={size}>
        <img ref={image} src={src} alt={drawing.description || drawing.title}
          style={size ? { width: size.width, height: size.height, maxWidth: "none" } : undefined}
          className={size ? "shrink-0" : "max-h-[85%] max-w-[95%]"} />
      </ZoomPan>
    </FloatingWindow>
  );
}

// The width a `diagram` block is laid out for, in steps so small resizes do not redraw it.
function useColumnWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current!;
    const update = () => setWidth(Math.floor(element.clientWidth / 16) * 16);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width || 720] as const;
}

async function laidOut(source: string, width: number): Promise<Drawing> {
  const spec = parseDiagram(source);
  await fontsReady();
  const layout = layoutDiagram(spec, Math.min(width, 1400), canvasMeasure());
  const themed = svgImage(diagramSvg(layout, { title: spec.title, description: spec.description, font: outfit }));
  return { ...themed, width: Math.ceil(layout.width), height: Math.ceil(layout.height) };
}

export function Diagram({ source, language = "mermaid", standalone }: DiagramProps & { standalone?(): void }) {
  const openViewer = useViewer();
  const inlineImage = useRef<HTMLImageElement>(null);
  const [wrapper, width] = useColumnWidth();
  const [result, setResult] = useState<{ source: string; language: string; drawing?: Drawing; error?: string }>();
  const [open, setOpen] = useState(false);
  const id = sourceId(language + source);
  const [before] = useState(() => drawnHeight(id));
  const [shown, setShown] = useState(false);
  const layoutWidth = language === "diagram" ? width : 0;
  useEffect(() => {
    let generation = 0;
    function render() {
      const current = ++generation;
      const active = () => current === generation;
      const fail = (error: string) => setResult({ source, language, error });
      if (language === "svg") {
        try {
          const drawing = svgImage(source);
          setResult({ source, language, drawing: { ...drawing, ...sized(drawing.svg) } });
        } catch (error) {
          fail(message(error));
        }
        return;
      }
      if (language === "diagram") {
        laidOut(source, layoutWidth).then(
          (drawing) => { if (active()) setResult({ source, language, drawing }); },
          (error: unknown) => { if (active()) fail(message(error)); },
        );
        return;
      }
      draw(source, active, (svg) => setResult({
        source, language, drawing: { ...sized(svg), title: source.match(/^\s*accTitle:\s*(.+)$/im)?.[1] || "Diagram" },
      }), fail);
    }
    const disconnect = observeTheme(render);
    render();
    return () => { generation++; disconnect(); };
  }, [source, language, layoutWidth]);
  let body;
  if (result?.source !== source || result.language !== language) {
    body = <div role="status" className={cn("grid place-items-center", !before && "min-h-32")} style={{ minHeight: before }}><span className="text-sm text-muted-foreground">Drawing diagram…</span></div>;
  } else if (!result.drawing) {
    body = (
      <div>
        <CodeBlock language={language === "diagram" ? "json" : language} code={source} />
        <p role="status" className="mt-1 whitespace-pre-wrap text-xs text-destructive">{result.error}</p>
      </div>
    );
  } else {
    const { drawing } = result;
    const src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(drawing.svg);
    if (standalone) return <div ref={wrapper} className="min-h-0 min-w-0 flex-1">
      <DiagramViewer source={source} language={language} drawing={drawing} src={src} onClose={standalone} />
    </div>;
    const titled = language === "diagram" && drawing.title !== "Diagram";
    body = (
      <>
        <VisualPin title={drawing.title}>{(pin) => (
          <div className="visual-inline relative min-w-0">
            {titled && <p className="mb-2 text-[0.9375rem] font-semibold leading-relaxed">{drawing.title}</p>}
            <button type="button" aria-label="Open diagram" aria-description={[drawing.title, drawing.description].filter(Boolean).join(". ")} onClick={() => openViewer(drawing.title, { type: "diagram", language, source }, () => setOpen(true))}
              className={(language === "diagram" ? "flex justify-start" : "grid place-items-center py-1") + " w-full min-w-0 cursor-zoom-in focus-visible:outline-2 focus-visible:outline-ring"}>
              <span className="sr-only">{drawing.title}</span>
              <img ref={inlineImage} src={src} alt={drawing.description || drawing.title}
                onLoad={() => { setShown(true); rememberHeight(id, wrapper.current?.offsetHeight ?? 0); }}
                style={drawing.width ? { width: drawing.width } : undefined}
                className={(language === "diagram" ? "" : "max-h-[32rem] ") + "h-auto min-w-0 max-w-full"} />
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
  return <div ref={wrapper} className="min-w-0" style={shown || result?.error ? undefined : { minHeight: before }}>{body}</div>;
}
