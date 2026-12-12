import { IconArrowUpRight, IconArrowBackUp, IconPencil, IconSend, IconSquare, IconTypography, IconX } from "@tabler/icons-react";
import { createContext, useContext, useEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";

type Save = (png: File, note: string) => Promise<void>;
export const AnnotationContext = createContext<Save | null>(null);
type Picture = { src: string; name: string; onClose(): void };
const tools = { Box: IconSquare, Arrow: IconArrowUpRight, Text: IconTypography };
type Tool = keyof typeof tools;
type Point = { x: number; y: number };
type Mark = { tool: Tool; from: Point; to: Point; label: string };

// A percentage-sized SVG has no intrinsic pixel width for a canvas.
function diagramSource(svg: string) {
  const root = new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("svg");
  if (root) {
    const { width, height } = root.viewBox.baseVal;
    if (width && height) {
      root.setAttribute("width", String(Math.ceil(width)));
      root.setAttribute("height", String(Math.ceil(height)));
    }
  }
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(root ? new XMLSerializer().serializeToString(root) : svg);
}

export function Annotate({ diagram, ...props }: Picture & { diagram?: string }) {
  const save = useContext(AnnotationContext);
  const [source, setSource] = useState<string | null>(null);
  if (!save) return null;
  return (
    <>
      <button type="button" className="flex h-8 items-center gap-1.5 rounded-full px-3 text-xs hover:bg-white/10" onClick={() => setSource(diagram ? diagramSource(diagram) : props.src)}>
        <IconPencil className="size-4" /> Annotate
      </button>
      {source && createPortal(<Editor {...props} src={source} save={save} cancel={() => setSource(null)} />, document.body)}
    </>
  );
}

function Shape({ mark, unit }: { mark: Mark; unit: number }) {
  const { from, to, tool, label } = mark;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (tool === "Text") {
    return <text x={from.x} y={from.y} fontSize={unit * 6} fontFamily="sans-serif" fontWeight="bold" stroke="white" paintOrder="stroke" fill="currentColor">{label}</text>;
  }
  if (tool === "Box") {
    return <rect x={Math.min(from.x, to.x)} y={Math.min(from.y, to.y)} width={Math.abs(dx)} height={Math.abs(dy)} />;
  }
  const length = Math.hypot(dx, dy);
  const head = Math.min(length / 2, unit * 4);
  return (
    <g transform={`translate(${from.x} ${from.y}) rotate(${Math.atan2(dy, dx) * 180 / Math.PI})`}>
      <path d={`M0 0 H${length} m-${head} -${head} L${length} 0 l-${head} ${head}`} />
    </g>
  );
}

// Rasterize exactly the overlay the user sees, independent of the viewer's scale.
async function flatten(image: HTMLImageElement, overlay: SVGSVGElement, name: string) {
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Cannot draw this picture.");
  ctx.drawImage(image, 0, 0);
  const copy = overlay.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("width", String(canvas.width));
  copy.setAttribute("height", String(canvas.height));
  copy.setAttribute("color", getComputedStyle(overlay).color);
  const drawing = new Image();
  drawing.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(copy));
  await drawing.decode();
  ctx.drawImage(drawing, 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((result) => result ? resolve(result) : reject(new Error("Cannot encode this picture as PNG.")), "image/png"),
  );
  return new File([blob], name.replace(/\.[^.]*$/, "") + "-marked.png", { type: blob.type });
}

function Editor({ src, name, onClose, save, cancel }: Picture & { save: Save; cancel(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const overlay = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [marks, setMarks] = useState<Mark[]>([]);
  const [active, setActive] = useState<Mark | null>(null);
  const [tool, setTool] = useState<Tool>("Box");
  const [label, setLabel] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const unit = Math.max(size.width, size.height) / 300;

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  const point = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: size.width * Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: size.height * Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    };
  };
  const send = async () => {
    if (!image.current || !overlay.current || busy) return;
    setBusy(true);
    setError("");
    try {
      await save(await flatten(image.current, overlay.current, name), note.trim());
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-label="Annotate picture"
      className="m-auto h-dvh max-h-full w-screen max-w-full bg-background text-foreground open:flex open:flex-col"
      onCancel={(event) => { event.preventDefault(); if (!busy) cancel(); }}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="flex flex-wrap items-center gap-1 border-b p-3">
        {(Object.keys(tools) as Tool[]).map((kind) => {
          const Icon = tools[kind];
          return (
            <Button key={kind} aria-pressed={kind === tool} variant={kind === tool ? "default" : "ghost"} onClick={() => setTool(kind)}>
              <Icon /> {kind}
            </Button>
          );
        })}
        <Button variant="ghost" disabled={busy || !marks.length} onClick={() => setMarks((all) => all.slice(0, -1))}>
          <IconArrowBackUp /> Undo
        </Button>
        <Button variant="ghost" className="ml-auto" disabled={busy} onClick={cancel}><IconX /> Cancel</Button>
        {tool === "Text" && (
          <input autoFocus className="w-full rounded-lg border p-2 text-sm" aria-label="Label" placeholder="Type a label, then click the picture to place it" value={label} onChange={(event) => setLabel(event.target.value)} />
        )}
      </div>
      <div className="grid min-h-0 flex-1 place-items-center bg-muted p-4 [container-type:size]">
        <div className="relative shadow-lg">
          <img
            ref={image}
            alt={name}
            crossOrigin="anonymous"
            src={src}
            draggable={false}
            className="block max-h-[100cqh] max-w-[100cqw]"
            onLoad={({ currentTarget }) => setSize({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })}
            onError={() => setError("Cannot load this picture for annotation.")}
          />
          {size.width > 0 && (
            <svg
              ref={overlay}
              aria-label="Drawing layer"
              viewBox={`0 0 ${size.width} ${size.height}`}
              className="absolute inset-0 size-full cursor-crosshair touch-none select-none text-primary"
              stroke="currentColor" strokeWidth={unit} strokeLinejoin="round" strokeLinecap="round" fill="none"
              onPointerDown={(event) => {
                if (busy || event.button !== 0 || !event.isPrimary) return;
                const from = point(event);
                const mark = { from, to: from, tool, label: label.trim() };
                if (tool === "Text") {
                  if (mark.label) setMarks([...marks, mark]);
                  return;
                }
                event.currentTarget.setPointerCapture(event.pointerId);
                setActive(mark);
              }}
              onPointerMove={(event) => { if (active && event.isPrimary) setActive({ ...active, to: point(event) }); }}
              onPointerCancel={() => setActive(null)}
              onPointerUp={(event) => {
                if (!active || !event.isPrimary) return;
                const to = point(event);
                if (to.x !== active.from.x || to.y !== active.from.y) setMarks([...marks, { ...active, to }]);
                setActive(null);
              }}
            >
              {marks.map((mark, i) => <Shape key={i} mark={mark} unit={unit} />)}
              {active && <Shape mark={active} unit={unit} />}
            </svg>
          )}
        </div>
      </div>
      {error && <p role="alert" className="px-4 pt-2 text-sm text-destructive">{error}</p>}
      <div className="flex items-center gap-3 border-t p-3">
        <textarea disabled={busy} rows={2} className="min-w-0 flex-1 resize-none rounded-lg border p-2 text-sm" aria-label="Note" placeholder="Add a note for the agent…" value={note} onChange={(event) => setNote(event.target.value)} />
        <Button disabled={!size.width || busy || !!active} onClick={() => void send()} title="Add the picture and note to your message">
          <IconSend /> {busy ? "Saving…" : "Send to composer"}
        </Button>
      </div>
    </dialog>
  );
}
