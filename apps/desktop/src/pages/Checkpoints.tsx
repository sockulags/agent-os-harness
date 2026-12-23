import { message as plainMessage } from "@/lib/utils";
import { useState } from "react";
import type { Api } from "@/api";
import type { CheckpointAction } from "@/contracts/CheckpointAction";
import type { CheckpointView } from "@/contracts/CheckpointView";
import { Button } from "@/components/ui/button";

function label(point: string) {
  return point.replace(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{3})-.+$/, "$1-$2-$3 $4:$5:$6.$7 UTC");
}

export function Checkpoints({ id, load }: { id: string; load: NonNullable<Api["checkpoints"]> }) {
  const [data, setData] = useState<CheckpointView>();
  const [selected, setSelected] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const latest = data?.points[0];

  async function act(action: CheckpointAction) {
    if (busy) return;
    setBusy(true);
    setConfirm(false);
    setMessage("");
    setSelected(undefined);
    try {
      const result = await load(id, action);
      setData(result);
      if (action.kind === "compare") setSelected(action.point);
      if (action.kind === "restore") setMessage("Restored. Save a new checkpoint before restoring again.");
      if (result.folder) setMessage("New working copy: " + result.folder);
    } catch (reason) {
      setMessage(plainMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset className="min-w-0 space-y-2 border-t pt-3 text-[0.8125rem] leading-5 wrap-anywhere" disabled={busy}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="sm" variant="outline" onClick={() => void act({ kind: "list" })}>Checkpoints</Button>
        {data && <Button size="sm" onClick={() => void act({ kind: "save" })}>Save checkpoint</Button>}
      </div>
      {busy && <p role="status">Reading the files…</p>}
      {message && <p role="status" className="rounded-lg bg-muted px-3 py-2">{message}</p>}
      {data && <p className="text-muted-foreground">Pause the work first, and leave nothing staged in Git. A checkpoint holds only files that Git tracks. You can compare any checkpoint with the latest one.</p>}
      {data && !latest && <p>No checkpoints saved.</p>}
      {latest && data?.points.map((point, index) => (
        <div key={point} className="flex flex-wrap items-center justify-between gap-1 rounded-lg bg-muted/50 px-2 py-1 text-xs tabular-nums">
          <span>{label(point)} {index === 0 && <strong className="font-medium text-teal-800 dark:text-teal-200">· Latest</strong>}</span>
          <Button size="xs" variant="ghost" aria-pressed={selected === point} className="aria-pressed:bg-teal-600/10 aria-pressed:text-teal-800 dark:aria-pressed:text-teal-200" aria-label={"Compare " + label(point)} onClick={() => void act({ kind: "compare", point, latest })}>Compare</Button>
        </div>
      ))}
      {data && selected && latest && (
        <div className="space-y-2">
          <p className="font-medium tabular-nums">Latest → {label(selected)}</p>
          <pre className="max-h-52 overflow-auto rounded-lg bg-muted p-2 text-xs">{data.diff || "No differences"}</pre>
          <div className="flex flex-wrap gap-2">
            <Button size="xs" variant="outline" onClick={() => void act({ kind: "fork", point: selected, latest })}>Open in its own working copy</Button>
            {data.diff && !confirm && <Button size="xs" variant="outline" onClick={() => setConfirm(true)}>Restore</Button>}
            {confirm && <>
              <p className="basis-full rounded-lg bg-amber-500/10 px-3 py-2 text-amber-900 dark:text-amber-200">Restore these files to the checkpoint?</p>
              <Button size="xs" variant="destructive" onClick={() => void act({ kind: "restore", point: selected, latest })}>Confirm restore</Button>
              <Button size="xs" variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button>
            </>}
          </div>
        </div>
      )}
    </fieldset>
  );
}
