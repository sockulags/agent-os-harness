import { useState } from "react";
import { IconPlayerPlay, IconRestore } from "@tabler/icons-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { ErrorText } from "./page";

interface HoldProps {
  id: string;
  stopping: boolean;
  undoBuilder?: string;
  files?: string[];
  onResume(id: string, guidance: string): Promise<void>;
  onUndoBuilder?(id: string, worker: string): Promise<void>;
}

export function ThreadHold({ id, stopping, undoBuilder, files, onResume, onUndoBuilder }: HoldProps) {
  const [guidance, setGuidance] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
      setConfirm(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  if (stopping) {
    return <p role="status" className="px-3 py-1 text-sm text-muted-foreground">Pausing. Wait for the agent and workers to stop before editing.</p>;
  }
  return (
    <section aria-label="Paused thread" className="flex flex-col gap-2 rounded-2xl bg-muted/50 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <strong>Paused · You can edit the project</strong>
        {undoBuilder && onUndoBuilder && !confirm && (
          <Button size="xs" variant="ghost" onClick={() => setConfirm(true)} disabled={busy}>
            <IconRestore /> Undo {undoBuilder}’s edit
          </Button>
        )}
      </div>
      {confirm && undoBuilder && onUndoBuilder ? (
        <>
          <p>Reverse the last accepted edit from {undoBuilder}? A later edit to an affected file blocks this action.</p>
          {files?.length ? <p className="max-h-20 overflow-auto font-mono text-xs break-all">{files.join(", ")}</p> : null}
          <div className="flex gap-2">
            <Button size="xs" variant="outline" disabled={busy} onClick={() => setConfirm(false)}>Cancel</Button>
            <Button size="xs" variant="destructive" disabled={busy} onClick={() => void run(() => onUndoBuilder(id, undoBuilder))}>Undo edit</Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">On resume, the agent will be asked to inspect your edits, update its plan and repeat affected checks.</p>
          <div className="flex items-center gap-2">
            <Input placeholder="What changed or should happen next? (optional)" aria-label="Resume instructions" value={guidance} onChange={(event) => setGuidance(event.target.value)} />
            <Button size="sm" disabled={busy} onClick={() => void run(() => onResume(id, guidance))}><IconPlayerPlay /> Resume</Button>
          </div>
        </>
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </section>
  );
}
