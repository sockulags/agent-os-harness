import { useContext, useState, type PointerEvent } from "react";
import type { ThreadItem } from "@/contracts/ThreadItem";
import { RenderContext } from "@/components/render-frame";

type Target = { kind: "web"; url: string } | { kind: "prototype"; id: string; title: string };
type Point = { x: number; y: number };
type Region = Point & { width: number; height: number };
type Size = Pick<Region, "width" | "height">;
type Pin = { id: string; region: Region; comment: string };
type Selection = { version: string; size: Size; pins: Pin[] };
type Props = { thread: string; items: ThreadItem[]; send(text: string): Promise<boolean> };

const sizes = {
  Phone: { width: 390, height: 844 },
  Tablet: { width: 768, height: 1024 },
  Desktop: { width: 1440, height: 900 },
};
const control = "rounded border px-2 py-1 hover:bg-muted aria-pressed:bg-secondary disabled:opacity-50";

function server(input: string): Target | null {
  if (!URL.canParse(input)) return null;
  const url = new URL(input);
  if (!["http:", "https:"].includes(url.protocol) || !["localhost", "127.0.0.1"].includes(url.hostname)
    || url.username || url.password || url.search || url.hash) return null;
  return { kind: "web", url: url.href };
}

function rectangle(a: Point, b: Point, size: Size): Region {
  return {
    x: Math.min(a.x, b.x, size.width - 1),
    y: Math.min(a.y, b.y, size.height - 1),
    width: Math.max(1, Math.abs(a.x - b.x)), height: Math.max(1, Math.abs(a.y - b.y)),
  };
}

function Shield({ size, pins, add }: { size: Size; pins: Pin[]; add(region: Region): void }) {
  const [drag, setDrag] = useState<{ pointer: number; start: Point; region: Region }>();
  function point(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(size.width, Math.round(event.clientX - bounds.left))),
      y: Math.max(0, Math.min(size.height, Math.round(event.clientY - bounds.top))),
    };
  }
  return <div aria-label="Select region" className="absolute inset-0 touch-none cursor-crosshair select-none"
    onPointerDown={event => {
      if (event.button !== 0 || drag) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      const start = point(event);
      setDrag({ pointer: event.pointerId, start, region: rectangle(start, start, size) });
    }}
    onPointerMove={event => {
      if (drag && drag.pointer === event.pointerId) setDrag({ ...drag, region: rectangle(drag.start, point(event), size) });
    }}
    onLostPointerCapture={() => setDrag(undefined)}
    onPointerCancel={() => setDrag(undefined)}
    onPointerUp={event => {
      if (!drag || drag.pointer !== event.pointerId) return;
      add(rectangle(drag.start, point(event), size));
      setDrag(undefined);
    }}>
    {[...pins.map(pin => pin.region), ...(drag ? [drag.region] : [])].map(({ x, y, width, height }, i) =>
      <div key={i} className="pointer-events-none absolute border-2 border-blue-600 bg-blue-500/15"
        style={{ left: x, top: y, width, height }}>
        <span className="absolute rounded bg-blue-600 px-1 text-white">{i + 1}</span>
      </div>)}
  </div>;
}

function dimensions(size: Size) {
  return `${size.width}×${size.height}`;
}

function label(target: Target) {
  const launch = target.kind === "web" ? `Launch URL: ${target.url}` : `Launch prototype: ${target.id}`;
  return `${launch} · Current location unverified`;
}

function feedback(thread: string, target: Target, selection: Selection) {
  return [
    `Visual preview feedback for thread ${thread} · ${label(target)}`,
    `View ${selection.version} · ${dimensions(selection.size)} CSS pixels. Regions are relative to the viewport, without verified code references.`,
    ...selection.pins.map(({ region, comment }, i) =>
      `${i + 1}. At ${region.x},${region.y} · ${dimensions(region)} · ${comment.trim()}`),
  ].join("\n");
}

function PreviewView({ target, thread, send }: Pick<Props, "thread" | "send"> & { target: Target }) {
  const render = useContext(RenderContext);
  const [size, setSize] = useState<Size>(sizes.Phone);
  const [version, setVersion] = useState(() => crypto.randomUUID());
  const [reload, setReload] = useState(0);
  const [inspect, setInspect] = useState(false);
  const [selection, setSelection] = useState<Selection>();
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const stale = selection && selection.version !== version;
  const src = target.kind === "web" ? target.url : render.src(target.id);
  function invalidate() {
    setVersion(crypto.randomUUID());
  }
  function resize(next: Size) {
    if (dimensions(size) === dimensions(next)) return;
    setSize(next);
    invalidate();
  }
  async function submit(notes: Selection) {
    setSending(true);
    try {
      if (await send(feedback(thread, target, notes))) setSelection(undefined);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  }
  return <>
    <div className="flex flex-wrap items-center gap-1">
      <button className={control} aria-pressed={!inspect} onClick={() => {
        if (inspect) invalidate();
        setInspect(false);
      }}>Interact</button>
      <button className={control} aria-pressed={inspect} onClick={() => setInspect(true)}>Inspect</button>
      <button className={control} onClick={() => { invalidate(); setReload(value => value + 1); }}>Reload</button>
      {Object.entries(sizes).map(([name, value]) =>
        <button key={name} className={control} aria-pressed={dimensions(value) === dimensions(size)}
          onClick={() => resize(value)}>{name}</button>)}
      <form className="flex gap-1" key={dimensions(size)} onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        resize({ width: Number(data.get("width")), height: Number(data.get("height")) });
      }}>
        {Object.entries(size).map(([axis, value]) =>
          <input key={axis} className="w-16 rounded border px-1" aria-label={axis} name={axis}
            type="number" min={100} max={4096} required defaultValue={value} />)}
        <button className={control}>Apply</button>
      </form>
    </div>
    <p className="break-all">{label(target)} · View {version.slice(0, 8)}</p>
    {inspect && <p>Drag to mark a region. Reload after live edits. In place changes cannot be detected.</p>}
    <div className="min-h-32 flex-1 overflow-auto bg-muted">
      <div className="relative mx-auto bg-white" style={size}>
        <iframe key={reload} title="Preview target" className="block size-full border-0" src={src}
          sandbox="allow-scripts" referrerPolicy="no-referrer" onLoad={invalidate}
          inert={inspect} tabIndex={inspect ? -1 : 0} style={{ pointerEvents: inspect ? "none" : undefined }} />
        {inspect && <Shield key={version} size={size} pins={stale ? [] : selection?.pins ?? []}
          add={region => {
            if (sending || stale) return;
            setFailed(false);
            setSelection({ version, size, pins: [...(selection?.pins ?? []), { id: crypto.randomUUID(), region, comment: "" }] });
          }} />}
      </div>
    </div>
    {selection && <fieldset disabled={sending} className="max-h-48 space-y-1 overflow-auto">
      {stale && <p>Stale selection · View {selection.version.slice(0, 8)} · {dimensions(selection.size)}. Remove old notes and select again.</p>}
      {selection.pins.map((pin, i) => <div key={pin.id} className="flex items-center gap-1">
        {i + 1}
        <input aria-label={`Comment ${i + 1}`} className="min-w-0 flex-1 rounded border p-1" placeholder="Comment"
          value={pin.comment} onChange={event => setSelection({ ...selection, pins: selection.pins.map(item =>
            item === pin ? { ...item, comment: event.target.value } : item) })} />
        <button className={control} onClick={() => setSelection(selection.pins.length === 1 ? undefined :
          { ...selection, pins: selection.pins.filter(item => item !== pin) })}>Remove</button>
      </div>)}
      {!stale && <button className={control} disabled={selection.pins.some(pin => !pin.comment.trim())}
        onClick={() => void submit(selection)}>Send feedback</button>}
      {failed && <p role="alert">Feedback could not be sent.</p>}
    </fieldset>}
  </>;
}

export function ThreadPreview({ thread, items, send }: Props) {
  const [url, setUrl] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [target, setTarget] = useState<Target>();
  const prototypes = items.filter(item => item.type === "render");
  return <aside aria-label="Thread preview" className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto border-l p-3 text-xs">
    <form className="flex gap-1" onSubmit={event => {
      event.preventDefault();
      const next = server(url);
      setInvalid(!next);
      if (next) setTarget(next);
    }}>
      <input className="min-w-0 flex-1 rounded border px-2" aria-label="Development server" placeholder="http://localhost:3000"
        value={url} onChange={event => setUrl(event.target.value)} />
      <button className={control}>Open</button>
    </form>
    {invalid && <p role="alert">Use a localhost or 127.0.0.1 HTTP or HTTPS URL without credentials, query or fragment.</p>}
    {prototypes.length > 0 && <div className="flex flex-wrap gap-1">
      {prototypes.map(({ id, title }) => <button key={id} className={control}
        onClick={() => { setInvalid(false); setTarget({ kind: "prototype", id, title }); }}>{title || id}</button>)}
    </div>}
    {target && <PreviewView key={JSON.stringify([thread, target])} target={target} thread={thread} send={send} />}
  </aside>;
}
