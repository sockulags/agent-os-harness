import { useContext, useEffect, useRef, useState } from "react";
import { IconCamera, IconPointer, IconFocus2, IconRefresh, IconDots } from "@tabler/icons-react";
import { RenderContext, sendTheme } from "@/components/render-frame";
import { observeTheme } from "@/components/visual-theme";
import { patch, control, dimensions, sizes, type Target, type Region, type Size, type Submit, type Selection } from "./model";
import { Frame, Shield } from "./Frame";
import { issueCounts, reportedControl } from "./inspect";
import { capture } from "./capture";
import { Keep } from "./shelf";
import { Recorder } from "./Recorder";
import { Notes } from "./Notes";

export function Stage({ hidden, target, thread, title, send }: {hidden: boolean; target: Exclude<Target,{kind:"window"}>; thread: string; title:string; send: Submit}) {
  const render = useContext(RenderContext);
  const frame = useRef<HTMLIFrameElement>(null);
  const [size, setSize] = useState<Size>(sizes.Phone);
  const [version, setVersion] = useState(() => crypto.randomUUID());
  const [reload, setReload] = useState(0);
  const [inspect, setInspect] = useState(false);
  const [fit, setFit] = useState(true);
  const [selection, setSelection] = useState<Selection>();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [counts, setCounts] = useState("");
  const [image, setImage] = useState<HTMLCanvasElement>();
  const [recording,setRecording] = useState(false);
  const [more, setMore] = useState(false);
  const [marking, setMarking] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const stale = Boolean(selection && selection.version !== version);
  const src = target.kind === "web" ? target.url : render.src(target.id);
  function invalidate() {
    setVersion(crypto.randomUUID());
  }
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => { if (hidden) pending.current?.abort(); }, [hidden]);
  useEffect(() => {
    const element = frame.current;
    if (!element || target.kind !== "prototype") return;
    const apply = () => {
      sendTheme(element);
      element.contentWindow?.postMessage({type:"mode", inline:false},"*");
    };
    element.addEventListener("load",apply);
    const stop = observeTheme(apply);
    return () => { stop(); element.removeEventListener("load",apply); };
  }, [target, reload]);
  const watching = inspect && !image && !stale && Boolean(selection);
  useEffect(() => {
    const element = frame.current;
    const receive = (event: MessageEvent) => {
      if (!element?.contentWindow || event.source !== element.contentWindow || event.data?.channel !== version) return;
      const data = event.data;
      if (data.type === "preview-counts" && !image && !stale) setCounts(issueCounts(data));
      if (data.type === "preview-change" && watching) invalidate();
      if (data.type === "preview-picked" && inspect && !image) {
        setSelection(value => value && value.version === version ? { ...value, pins:value.pins.map(pin =>
          pin.id === data.pin && pin.region.width === 1 && pin.region.height === 1
            ? reportedControl(data,pin,size) : pin) } : value);
      }
    };
    window.addEventListener("message",receive);
    if (!image) element?.contentWindow?.postMessage({type:"preview-watch", channel:version, inspect:watching},"*");
    return () => window.removeEventListener("message",receive);
  }, [version, inspect, image, size, watching, stale]);
  function live() {
    setImage(undefined);
    setInspect(false);
    setError("");
    invalidate();
  }
  function resize(next: Size) {
    if (dimensions(size) === dimensions(next)) return;
    setSize(next);
    live();
  }
  async function freeze() {
    const controller = new AbortController();
    pending.current = controller;
    setError("");
    setFit(true);
    setMarking(true);
    try {
      const result = await capture(size,controller.signal);
      if (controller.signal.aborted) return;
      setImage(result);
      setInspect(true);
      invalidate();
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
    } finally { setMarking(false); }
  }
  function add(region: Region) {
    if (sending || stale || marking) return;
    if (image) region = patch(region,size);
    const id = crypto.randomUUID();
    setSelection({ version, size, pins: [...(selection?.pins ?? []), { id, region, comment:"" }] });
    if (!image && region.width === 1 && region.height === 1) {
      frame.current?.contentWindow?.postMessage({type:"preview-pick", channel:version, pin:id, x:region.x, y:region.y},"*");
    }
  }
  return <>
    <div className="flex flex-wrap items-center gap-1">
      <fieldset disabled={marking || sending || recording} className="contents">
        <button className={control} aria-pressed={!inspect} onClick={() => inspect && live()}><IconPointer/>Interact</button>
        <button className={control} aria-pressed={inspect} onClick={() => setInspect(true)}><IconFocus2/>Inspect</button>
        <span aria-hidden className="mx-1 h-4 border-l"/>
        {Object.entries(sizes).map(([name,value]) => <button key={name} className={control}
          aria-pressed={dimensions(value) === dimensions(size)} onClick={() => resize(value)}>{name}</button>)}
        <button className={control + " ml-auto"} aria-label="Reload" title="Reload" onClick={() => { live(); setCounts(""); setReload(value => value+1); }}><IconRefresh/></button>
        <button className={control} aria-label="More preview tools" title="Snapshot, recording and size" aria-expanded={more} onClick={() => setMore(!more)}><IconDots/></button>
      </fieldset>
    </div>
    {/* A frozen or recording preview keeps its tools in reach. */}
    {(more || image || recording) && <div className="flex flex-wrap items-center gap-1 rounded-lg bg-muted/40 px-1 py-1">
      <fieldset disabled={marking || sending || recording} className="contents">
        {image ? <Keep {...{thread,title,image,target,version,size}}/> :
        <button className={control} title="Choose this Harness window to freeze the preview for image crops"
          disabled={Boolean(selection)} onClick={() => void freeze()}><IconCamera/>Snapshot</button>}
      </fieldset>
      {!hidden && !image && <Recorder disabled={inspect || marking || Boolean(selection)}
        {...{thread,target,send,size,version}} onActive={value => {
        setRecording(value);
        if (value) setFit(true);
      }}/>}
      <fieldset disabled={marking || sending || recording} className="contents">
        <button className={control} aria-pressed={fit} onClick={() => setFit(!fit)}>Fit</button>
        <form className="ml-auto flex items-center gap-1 text-muted-foreground" key={dimensions(size)} onSubmit={event => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          resize({width:Number(data.get("width")),height:Number(data.get("height"))});
        }}>
          <input aria-label="width" name="width" className="w-14 rounded border px-1 py-1" type="number" min={100} max={4096} required defaultValue={size.width} />
          ×
          <input aria-label="height" name="height" className="w-14 rounded border px-1 py-1" type="number" min={100} max={4096} required defaultValue={size.height} />
          <button className={control}>Apply</button>
        </form>
      </fieldset>
    </div>}
    <Frame size={size} fit={fit} marking={marking || recording}>
      <iframe ref={frame} key={reload} title="Preview target" className="block size-full border-0" src={src}
        sandbox="allow-scripts" referrerPolicy="no-referrer" onLoad={() => {
          if (!image) { setCounts(""); invalidate(); }
        }} inert={inspect} tabIndex={inspect ? -1 : 0} style={{ visibility:image ? "hidden" : undefined, pointerEvents:inspect ? "none" : undefined }} />
      {image && <div className="absolute inset-0" ref={node => {
        if (node) { image.className="size-full"; node.replaceChildren(image); }
      }} />}
      {inspect && <Shield key={version} size={size} pins={stale ? [] : selection?.pins ?? []} add={add}/>}
    </Frame>
    <div className="flex items-center justify-between gap-2 text-[0.7rem] text-muted-foreground">
      <span className="min-w-0 truncate">{marking ? "Select this Harness window" : image ? "Snapshot · Drag to attach a crop" :
        inspect ? "Click or drag to comment" : target.kind === "web" ? target.url : target.title}</span>
      <span className="shrink-0">{image ? "Frozen" : "Live"} · {dimensions(size)}</span>
    </div>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {selection && <Notes key={selection.version} {...{thread,target,selection,setSelection,send,stale,image,counts}} busy={sending} onBusy={setSending} />}
  </>;
}
