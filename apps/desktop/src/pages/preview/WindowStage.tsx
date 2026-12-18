import { useEffect, useRef, useState } from "react";
import { IconCamera, IconFocus2, IconPointer } from "@tabler/icons-react";
import { patch, control, dimensions, type Target, type Region, type Submit, type Selection, type Size } from "./model";
import { Frame, Shield } from "./Frame";
import { readFrame } from "./capture";
import { Notes } from "./Notes";
import { Recorder } from "./Recorder";
import type { Feed } from "./recording";
import { Keep } from "./shelf";

export type WindowTarget = Extract<Target,{kind:"window"}>;
type Props = {hidden:boolean; target:WindowTarget; thread:string; title:string; send:Submit; source:Feed; close():void};

export function WindowStage({hidden, target, thread, title, send, source, close}: Props) {
  const {video,track} = source;
  const dimensionsNow = () => ({width:video.videoWidth,height:video.videoHeight});
  const [size,setSize] = useState<Size>(dimensionsNow);
  const [version,setVersion] = useState(() => crypto.randomUUID());
  const [selection,setSelection] = useState<Selection>();
  const [image,setImage] = useState<HTMLCanvasElement>();
  const [ended,setEnded] = useState(false);
  const [muted,setMuted] = useState(track.muted);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [recording,setRecording] = useState(false);
  const [fit,setFit] = useState(true);
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (hidden) { source.stop(); setEnded(true); }
  },[hidden,source]);
  useEffect(() => {
    const ended = () => { setEnded(true); source.stop(); };
    const muted = () => setMuted(track.muted);
    const resize = () => {
      if (!image && video.videoWidth && video.videoHeight) {
        setSize({width:video.videoWidth,height:video.videoHeight});
        setVersion(crypto.randomUUID());
      }
    };
    if (track.readyState !== "live") ended();
    track.addEventListener("ended",ended);
    track.addEventListener("mute",muted);
    track.addEventListener("unmute",muted);
    video.addEventListener("resize",resize);
    return () => {
      track.removeEventListener("ended",ended);
      track.removeEventListener("mute",muted);
      track.removeEventListener("unmute",muted);
      video.removeEventListener("resize",resize);
    };
  },[track,video,image,source]);
  useEffect(() => {
    const element = image || video;
    element.className = "size-full object-contain";
    host.current?.replaceChildren(element);
    if (!image && !ended) void video.play().catch(() => setError("The live window is unavailable."));
  },[video,image,ended]);
  function freeze() {
    if (track.muted || track.readyState !== "live" || image) return;
    try {
      const current = readFrame(video,undefined);
      setImage(current);
      setSize({width:current.width,height:current.height});
      setVersion(crypto.randomUUID());
      setError("");
    } catch (reason) { setError(String(reason)); }
  }
  function live() {
    if (!video.videoWidth || !video.videoHeight) return setError("Window unavailable.");
    setError("");
    setImage(undefined);
    setSize(dimensionsNow());
    setVersion(crypto.randomUUID());
  }
  function add(region:Region) {
    if (!image || busy || (selection && selection.version !== version)) return;
    const pin = {id:crypto.randomUUID(),region:patch(region,size),comment:""};
    setSelection({version,size,pins:[...(selection?.pins ?? []),pin]});
  }
  const offline = ended || muted;
  return <>
    <div className="flex flex-wrap items-center gap-1">
      <button className={control} disabled={busy || offline || recording} aria-pressed={!image}
        onClick={() => image && live()}><IconPointer/>Interact</button>
      <button className={control} disabled={busy || offline || recording} aria-pressed={Boolean(image)}
        onClick={freeze}><IconFocus2/>Inspect</button>
      {image ? <Keep {...{thread,title,image,target,version,size}}/> : <>
        <button className={control} disabled={busy || offline || recording} onClick={freeze}><IconCamera/>Snapshot</button>
        {!hidden && <Recorder disabled={offline} {...{thread,target,send,source,size,version}} onActive={setRecording}/>}
      </>}
      <button className={control} onClick={() => setFit(!fit)} aria-pressed={fit}>Fit</button>
      <button className={control+" ml-auto"} onClick={() => { if (ended) close(); else { source.stop(); setEnded(true); } }}>{ended ? "Close" : "Stop sharing"}</button>
    </div>
    <p className="text-muted-foreground" role="status">{ended ? "Sharing ended. Select a window again to reconnect." :
      muted ? "Window unavailable. Sharing is paused." : image ? "Frozen snapshot · Drag to mark a region." :
        "Sharing one window. Use the original app to interact. Inspect freezes this view."}</p>
    <Frame size={size} fit={fit}>
      <div ref={host} className="size-full bg-black" hidden={offline && !image} />
      {offline && !image && <div className="absolute inset-0 bg-muted" />}
      {image && <Shield size={size} pins={selection?.version === version ? selection.pins : []} add={add}/>}
    </Frame>
    <div className="flex justify-between gap-2 text-muted-foreground">
      <span>{image ? "Snapshot" : ended ? "Closed" : "Window"} · {dimensions(size)} px</span>
      <span className="font-mono">{version.slice(0,8)}</span>
    </div>
    {error && <p role="alert">{error}</p>}
    {selection && <Notes key={selection.version} {...{thread,target,selection,setSelection,send,image}} counts=""
      stale={version !== selection.version} busy={busy} onBusy={setBusy}/>}
  </>;
}
