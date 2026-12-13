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
      if (result.folder) setMessage("Separate checkout: " + result.folder);
    } catch (reason) {
      setMessage(String(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset className="space-y-2 border-t pt-3 text-xs" disabled={busy}>
      <div className="flex items-center justify-between gap-2">
        <Button size="sm" variant="outline" onClick={() => void act({ kind: "list" })}>Checkpoints</Button>
        {data && <Button size="sm" onClick={() => void act({ kind: "save" })}>Save checkpoint</Button>}
      </div>
      {busy && <p role="status">Reading checkout…</p>}
      {message && <p role="status" className="break-all">{message}</p>}
      {data && <p className="text-muted-foreground">Tracked files only. Pause active work and leave the index clean. Compare a saved point with the latest one.</p>}
      {data && !latest && <p>No checkpoints saved.</p>}
      {latest && data?.points.map((point, index) => (
        <div key={point} className="flex flex-wrap items-center justify-between gap-1">
          <span>{label(point)} {index === 0 && "· Latest"}</span>
          <Button size="xs" variant="ghost" aria-label={"Compare " + label(point)} onClick={() => void act({ kind: "compare", point, latest })}>Compare</Button>
        </div>
      ))}
      {data && selected && latest && (
        <div className="space-y-2">
          <p>Latest → {label(selected)}</p>
          <pre className="max-h-52 overflow-auto rounded-lg bg-muted p-2">{data.diff || "No differences"}</pre>
          <div className="flex flex-wrap gap-2">
            <Button size="xs" variant="outline" onClick={() => void act({ kind: "fork", point: selected, latest })}>Open separate checkout</Button>
            {data.diff && !confirm && <Button size="xs" variant="outline" onClick={() => setConfirm(true)}>Restore</Button>}
            {confirm && <>
              <p>Apply this diff to existing files in the current checkout?</p>
              <Button size="xs" variant="destructive" onClick={() => void act({ kind: "restore", point: selected, latest })}>Confirm restore</Button>
              <Button size="xs" variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button>
            </>}
          </div>
        </div>
      )}
    </fieldset>
  );
}
