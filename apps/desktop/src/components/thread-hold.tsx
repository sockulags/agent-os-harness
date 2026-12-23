import { message } from "@/lib/utils";
import { useState } from "react";
import { IconPlayerPlay, IconRestore } from "@tabler/icons-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { ErrorText } from "./page";

import { useResumeTasks, type ResumeView } from "./resume-tasks";

interface HoldProps {
  view?: ResumeView;
  id: string;
  stopping: boolean;
  reserve?: number;
  undoBuilder?: string;
  files?: string[];
  onResume(id: string, guidance: string, releaseReserve?: number, excluded?: import("@/contracts/TaskLink").TaskLink[]): Promise<void>;
  onUndoBuilder?(id: string, worker: string): Promise<void>;
}

export function ThreadHold({ view, id, reserve, stopping, undoBuilder, files, onResume, onUndoBuilder }: HoldProps) {
  const tasks = useResumeTasks(view);
  const [release, setRelease] = useState(false);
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
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  };
  const resume = () => {
    const choice = [guidance, tasks.instructions].filter(Boolean).join("\n\n");
    if (tasks.excluded) return onResume(id, choice, release ? reserve : undefined, tasks.excluded);
    return release && reserve ? onResume(id, choice, reserve) : onResume(id, choice);
  };
  if (stopping) {
    return <p role="status" className="px-3 py-1 text-sm">Pausing. Wait for the agent and workers to stop before editing.</p>;
  }
  return (
    <section aria-label="Paused thread" className="flex flex-col gap-2 rounded-2xl border border-teal-600/25 bg-teal-500/5 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Paused. You can edit the project.</h3>
        {undoBuilder && onUndoBuilder && !confirm && (
          <Button size="sm" variant="ghost" className="h-auto max-w-full py-1 whitespace-normal wrap-anywhere" onClick={() => setConfirm(true)} disabled={busy}>
            <IconRestore /> Undo {undoBuilder}’s edit
          </Button>
        )}
      </div>
      {confirm && undoBuilder && onUndoBuilder ? (
        <>
          <p className="wrap-anywhere">Undo the last accepted edit from {undoBuilder}? Harness blocks the undo if an affected file has changed since then.</p>
          {files?.length ? (
            <ul aria-label="Affected files" className="max-h-20 overflow-auto rounded-lg bg-background/70 px-3 py-2 font-mono text-xs wrap-anywhere">
              {files.map((file) => <li key={file}>{file}</li>)}
            </ul>
          ) : null}
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirm(false)}>Cancel</Button>
            <Button size="sm" variant="destructive" disabled={busy} onClick={() => void run(() => onUndoBuilder(id, undoBuilder))}>Undo edit</Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">Resume asks the agent to look at your edits, update its plan and run the checks they affect again.</p>
          {tasks.options}
          {reserve && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={release} onChange={event => setRelease(event.target.checked)} />Also use the last {reserve}% that is kept back</label>}
          <div className="flex flex-wrap items-center gap-2">
            <Input className="flex-auto basis-52 rounded-lg bg-background/70 text-sm" placeholder="Instructions (optional)" aria-label="Resume instructions" value={guidance} onChange={(event) => setGuidance(event.target.value)} />
            <Button size="sm" disabled={busy || tasks.disabled} onClick={() => void run(resume)}><IconPlayerPlay /> Resume</Button>
          </div>
        </>
      )}
      {error && <ErrorText className="max-h-24 overflow-auto whitespace-pre-wrap wrap-anywhere">{error}</ErrorText>}
    </section>
  );
}
