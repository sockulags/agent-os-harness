import { useLayoutEffect, useRef, useState } from "react";
import { IconTrash } from "@tabler/icons-react";
import { patch, control, dimensions, type Selection, type Submit } from "./model";
import { Frame, Shield } from "./Frame";
import { Notes } from "./Notes";
import { forget, type Shot, useSnapshots } from "./shelf";

function Panel({shot,thread,send}: {shot:Shot;thread:string;send:Submit}) {
  const {size,image,version,target} = shot;
  const [selection,setSelection] = useState<Selection>();
  const [busy,setBusy] = useState(false);
  const [reference,setReference] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const current = thread === shot.thread;
  useLayoutEffect(() => {
    canvas.current?.getContext("2d")?.drawImage(image,0,0);
  },[image]);
  return <>
    <Frame size={size} fit>
      <canvas ref={canvas} className="size-full" aria-label="Saved snapshot" width={image.width} height={image.height}/>
      {(current || reference) && <Shield size={size} pins={selection?.pins ?? []} add={region => {
        if (busy) return;
        setSelection({size,version,pins:[...(selection?.pins ?? []),{region:patch(region,size),id:crypto.randomUUID(),comment:""}]});
      }}/>}
    </Frame>
    {current || reference ?
      <p className="text-muted-foreground">{current ? "Drag to comment on this snapshot." : "Reference from another thread. Feedback goes to the open thread."}</p> :
      <button className={control+" border"} onClick={() => setReference(true)}>Use as a reference in this thread</button>}
    {selection && <div className="min-w-0 [&>fieldset]:max-h-44"><Notes {...{target,selection,setSelection,image,busy}} thread={shot.thread} counts="" stale={false} onBusy={setBusy}
      send={(text,files) => send(current ? text : `Reference only, from another thread.\n${text}`,files)} /></div>}
  </>;
}

export function Compare({thread,send}: {thread:string;send:Submit}) {
  const shots = useSnapshots();
  const [a,chooseA] = useState(shots.at(-2)?.version);
  const [b,chooseB] = useState(shots.at(-1)?.version);
  const first = shots.find(s => s.version === a) ?? shots.find(s => s.version !== b) ?? shots[0];
  const second = shots.find(s => s.version === b && s !== first) ?? shots.find(s => s !== first);
  function side(name:string, shot:Shot, other:Shot | undefined, select:(value:string)=>void) {
    return <section aria-label={name} className="row-span-5 grid min-h-0 min-w-0 grid-rows-subgrid">
      <div className="flex items-center gap-1">
        <b className="text-sm">{name}</b>
        <select className="app-select min-w-0 flex-1 truncate rounded-md border bg-background p-2" aria-label={`Snapshot ${name}`}
          value={shot.version} onChange={event => select(event.target.value)}>
          {shots.map((option,i) => <option key={option.version} value={option.version} disabled={option === other}>
            {i+1} · {option.title} · {option.version.slice(0,8)}
          </option>)}
        </select>
        <button className={control} aria-label={`Remove snapshot ${name}`} title="Remove from memory" onClick={() => forget(shot.version)}><IconTrash/></button>
      </div>
      <div className="flex flex-wrap gap-1 font-mono text-[0.7rem] text-muted-foreground">
        <span className="truncate" title={shot.thread}>{shot.thread === thread ? "This thread" : "Other thread"}</span>
        · <span className="min-w-0 max-w-[42%] truncate">{shot.target.kind === "prototype" ? shot.target.title :
          shot.target.kind === "web" ? shot.target.url : "Window"}</span> · {dimensions(shot.size)} · {shot.version.slice(0,8)}
      </div>
      <Panel key={JSON.stringify([thread,shot.version])} {...{shot,thread,send}} />
    </section>;
  }
  return <div className="flex min-h-0 flex-1 flex-col gap-3">
    <p className="text-muted-foreground">Frozen snapshots · Kept in memory until you remove them or exit Harness.</p>
    {first && second && dimensions(first.size)!==dimensions(second.size) &&
      <p role="status">Different viewport sizes. Capture both at the same size for a direct comparison.</p>}
    <div className="grid min-h-60 min-w-[32rem] flex-1 grid-cols-2 grid-rows-[auto_auto_minmax(10rem,1fr)_auto_auto] gap-x-3 gap-y-2">
      {first && side("A",first,second,chooseA)}
      {second ? side("B",second,first,chooseB) :
        <p className="self-center text-center text-muted-foreground">Keep another snapshot here or in a different thread.</p>}
    </div>
  </div>;
}
