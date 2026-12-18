import { useEffect, useRef, useState } from "react";
import { IconVideo, IconPlayerStopFilled } from "@tabler/icons-react";
import { control, dimensions, label, type Target, type Size, type Submit } from "./model";
import { record, type Feed } from "./recording";

type Clip = { source: Blob; version: string; size: Size };

function Review({ clip, target, thread, send, close }: {
  clip: Clip; target: Target; thread: string; send: Submit; close(): void;
}) {
  const [url,setUrl] = useState("");
  const [comment,setComment] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);
  useEffect(() => {
    const next = URL.createObjectURL(clip.source);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  },[clip]);
  async function submit() {
    setBusy(true);
    try {
      const file = new File([clip.source], "interaction-" + clip.version.slice(0,8) + ".webm",{type:clip.source.type});
      const sent = await send([`Interaction clip for thread ${thread} · ${label(target)}`,
        `View ${clip.version} · ${dimensions(clip.size)} at start · no audio`,comment.trim()].join("\n"),[file]);
      if (sent) close();
      else setError(true);
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <section className="absolute inset-0 z-10 flex min-h-0 flex-col gap-3 bg-background p-4" aria-label="Review clip">
    <strong className="text-sm">Review recording</strong>
    <video src={url || undefined} controls className="min-h-24 flex-1 rounded-xl bg-black object-contain" />
    <p className="text-muted-foreground">Check the clip for private details before sending. No audio was recorded.</p>
    <textarea className="rounded-lg border p-2" placeholder="What should change?" aria-label="Recording comment"
      value={comment} onChange={event => setComment(event.target.value)} />
    {error && <p role="alert">Could not send this clip. You can try again.</p>}
    <div className="flex justify-end gap-2">
      <button disabled={busy} className={control} onClick={close}>Discard clip</button>
      <button disabled={busy} className="rounded-md bg-primary px-3 py-2 text-primary-foreground" onClick={() => void submit()}>Send clip</button>
    </div>
  </section>;
}

export function Recorder({ disabled, target, thread, send, size, version, source, onActive }: {
  disabled?: boolean; target: Target; thread: string; send: Submit; size: Size; version: string; source?: Feed; onActive(value: boolean): void;
}) {
  const controller = useRef<AbortController | null>(null);
  const [stop,setStop] = useState<() => void>();
  const [clip,setClip] = useState<Clip>();
  const [error,setError] = useState("");
  const [starting,setStarting] = useState(false);
  useEffect(() => () => controller.current?.abort(), []);
  async function start() {
    const request = new AbortController();
    controller.current = request;
    setStarting(true);
    setError("");
    onActive(true);
    try {
      const data = await record(source,size,request.signal,finish => {
        setStarting(false);
        setStop(() => finish);
      });
      if (!request.signal.aborted) setClip({source:data,size,version});
    } catch (reason) {
      if (!request.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
    } finally { setStarting(false); setStop(undefined); onActive(false); }
  }
  // Keep the frame still when switching modes or opening the picker on narrow screens.
  const button = control + " w-[4.75rem] max-[30rem]:w-8";
  return <>
    {stop ? <button className={button+" text-destructive"} title="Stop recording" aria-label="Stop recording" onClick={stop}>
      <IconPlayerStopFilled/><span className="max-[30rem]:sr-only">Stop</span></button> :
      <button className={button} disabled={disabled || starting} title={source ? "Record this window for up to 12 seconds" : "Choose the Harness window to record just the preview for up to 12 seconds"}
        onClick={() => void start()}><IconVideo/><span className="max-[30rem]:sr-only">{starting ? "Starting" : "Record"}</span></button>}
    {clip && <Review {...{clip,target,thread,send}} close={() => setClip(undefined)} />}
    {error && <button className="text-left text-destructive" onClick={() => setError("")}>{error} ×</button>}
  </>;
}
