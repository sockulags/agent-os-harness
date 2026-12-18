import { useMemo, useState } from "react";
import { crop, imageFile } from "./capture";
import { control, dimensions, feedback, type Pin, type Selection, type Submit, type Target } from "./model";

function Cutout({ image, selection, pin, enabled, toggle }: {
  image: HTMLCanvasElement; selection: Selection; pin: Pin; enabled: boolean; toggle(): void;
}) {
  const src = useMemo(() => crop(image, selection.size, pin.region).toDataURL(), [image, selection.size, pin.region]);
  return <label className="flex items-center gap-2 text-muted-foreground">
    <input type="checkbox" checked={enabled} onChange={toggle} />
    Attach crop
    <img alt="Selected crop" className="max-h-20 max-w-[60%] rounded border object-contain" src={src} />
  </label>;
}

export function Notes({ thread, target, selection, setSelection, send, stale, image, counts, busy, onBusy }: {
  thread: string; target: Target; selection: Selection; setSelection(value?: Selection): void;
  send: Submit; stale: boolean; image?: HTMLCanvasElement; counts: string; busy: boolean; onBusy(value: boolean): void;
}) {
  const [include, setInclude] = useState<string[]>([]);
  const [diagnostics, setDiagnostics] = useState(false);
  const [failed, setFailed] = useState(false);
  async function submit() {
    onBusy(true);
    setFailed(false);
    try {
      const extras: string[] = [];
      const files: File[] = [];
      if (image) {
        extras.push("Marked on a frozen snapshot.");
        for (const [index,pin] of selection.pins.entries()) {
          if (!include.includes(pin.id)) continue;
          const name = `view-${selection.version.slice(0,8)}-pin-${index+1}`;
          files.push(await imageFile(crop(image,selection.size,pin.region), name));
          extras.push(`Crop for comment ${index+1} · ${name}.png`);
        }
      }
      if (counts && diagnostics) extras.push(counts);
      const message = feedback(thread, target, selection, extras);
      if (await send(message, files)) setSelection();
      else setFailed(true);
    } catch { setFailed(true); }
    finally { onBusy(false); }
  }

  return <fieldset disabled={busy} className="flex max-h-[34%] min-h-24 flex-col gap-2">
    {stale && <p className="text-amber-700 dark:text-amber-300">Stale selection · View {selection.version.slice(0,8)} · {dimensions(selection.size)}. Remove old notes and select again.</p>}
    <div className="thin-scrollbar min-h-0 space-y-2 overflow-auto">
      {selection.pins.map((pin, i) => <div key={pin.id} className="space-y-1">
        <div className="flex items-center gap-1">
          <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">{i+1}</span>
          {pin.role && <span className="text-muted-foreground">{pin.role}</span>}
          <input aria-label={`Comment ${i+1}`} autoFocus className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1.5" placeholder="What should change?"
            value={pin.comment} onChange={event => setSelection({ ...selection, pins: selection.pins.map(item =>
              item === pin ? { ...item, comment:event.target.value } : item) })} />
          <button className={control} onClick={() => setSelection(selection.pins.length === 1 ? undefined :
            { ...selection, pins: selection.pins.filter(item => item !== pin) })}>Remove</button>
        </div>
        {image && !stale && <Cutout image={image} selection={selection} pin={pin} enabled={include.includes(pin.id)}
          toggle={() => setInclude(current => current.includes(pin.id) ? current.filter(id => id !== pin.id) : [...current,pin.id])} />}
      </div>)}
      {!stale && counts && <label className="flex items-center gap-2"><input type="checkbox" checked={diagnostics}
        onChange={event => setDiagnostics(event.target.checked)} /> Include counts · {counts}</label>}
      {failed && <p role="alert">Feedback could not be sent. Your notes are still here.</p>}
    </div>
    {!stale && <button className="min-h-8 self-end rounded-lg bg-primary px-3 font-medium text-primary-foreground disabled:opacity-50"
      disabled={selection.pins.some(pin => !pin.comment.trim())} onClick={() => void submit()}>Send feedback</button>}
  </fieldset>;
}
