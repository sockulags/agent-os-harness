import { useContext, useRef, useState } from "react";
import { IconArrowRight, IconBrowser, IconFileTypeHtml, IconMaximize, IconMinimize, IconX } from "@tabler/icons-react";
import type { ThreadItem } from "@/contracts/ThreadItem";
import { MediaContext } from "@/components/media";
import { Stage } from "./preview/Stage";
import { control, server, sources, type Submit, type Target } from "./preview/model";

type Props = { thread: string; items: ThreadItem[]; send: Submit; close?(): void };

export function ThreadPreview({ thread, items, send, close }: Props) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [target, setTarget] = useState<Target>();
  const [full, setFull] = useState(false);
  const media = useContext(MediaContext);
  const load = useRef(0);
  const prototypes = sources(items);
  async function open({ id, path, title }: (typeof prototypes)[number]) {
    const current = ++load.current;
    setError("");
    try {
      const page = path ? await media.previewHtml(thread,path) : id;
      if (page && current === load.current) setTarget({kind:"prototype",id:page,title});
    } catch (reason) { if (current === load.current) setError(String(reason)); }
  }
  return <aside aria-label="Thread preview" className={`flex min-h-0 min-w-0 flex-col gap-2 overflow-auto bg-background p-3 text-xs
    ${full ? "absolute inset-0 z-30" : "border-l @max-[56rem]:absolute @max-[56rem]:inset-0 @max-[56rem]:z-30 @min-[56rem]:w-[52%]"}`}>
    <div className="flex items-center gap-1">
      <IconBrowser className="mr-1 size-4 text-muted-foreground" />
      <h3 className="mr-auto font-heading text-sm font-semibold">Preview</h3>
      <button className={control + " @max-[56rem]:hidden"} aria-label={full ? "Restore preview" : "Expand preview"}
        onClick={() => setFull(!full)}>{full ? <IconMinimize/> : <IconMaximize/>}</button>
      {close && <button className={control} aria-label="Close preview" onClick={close}><IconX/></button>}
    </div>
    <form className="flex items-center gap-1 rounded-lg border bg-muted/40 px-1 focus-within:ring-1 focus-within:ring-ring" onSubmit={event => {
      event.preventDefault();
      const next = server(url);
      setError(next ? "" : "Use a localhost or 127.0.0.1 HTTP or HTTPS URL without credentials, query or fragment.");
      if (next) { ++load.current; setTarget(next); }
    }}>
      <input className="min-w-0 flex-1 px-2 py-2 outline-none" aria-label="Development server" placeholder="http://localhost:3000"
        value={url} onChange={event => setUrl(event.target.value)} />
      <button className={control}>Open <IconArrowRight/></button>
    </form>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {prototypes.length > 0 && <div className="thin-scrollbar flex shrink-0 gap-1 overflow-x-auto">
      {prototypes.map(source => <button key={source.path ?? source.id} className={control + " max-w-[85%] border"}
        aria-pressed={target?.kind === "prototype" && target.id === source.id}
        onClick={() => void open(source)}><IconFileTypeHtml/><span className="truncate">{source.title}</span></button>)}
    </div>}
    {target ? <Stage key={JSON.stringify([thread,target])} {...{target,thread,send}} /> :
      <div className="grid flex-1 place-content-center justify-items-center gap-2 rounded-xl border border-dashed p-6 text-center">
        <IconBrowser className="mb-1 size-8 text-muted-foreground" stroke={1.4}/>
        <p className="font-heading text-sm font-semibold">Try a page beside the conversation</p>
        <p className="max-w-64 leading-relaxed text-muted-foreground">Open a local server or pick an HTML result from this thread. Choose Inspect to mark what you want the agent to change.</p>
      </div>}
  </aside>;
}
