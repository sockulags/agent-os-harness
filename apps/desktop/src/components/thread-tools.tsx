import { cn, message } from "@/lib/utils";
import { IconX } from "@tabler/icons-react";
import type { PathConflict } from "../contracts/PathConflict";
import { useEffect, useRef, useState } from "react";

import type { ThreadRow } from "../contracts/ThreadRow";
import { OneByOne } from "./one-by-one";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "./ui/dialog";

interface Props {
  tool: "inbox" | "conflicts";
  scan?: () => Promise<PathConflict[]>;
  rows: ThreadRow[];
  onClose(): void;
  onOpen(id: string): void;
  onAnswer(thread: string, card: string, answer: string): Promise<void>;
  onSkip?(thread: string, card: string): Promise<void>;
}

function ConflictList({ scan, onOpen, rows }: { scan: () => Promise<PathConflict[]>; onOpen: Props["onOpen"]; rows: ThreadRow[] }) {
  const [files, setFiles] = useState<PathConflict[]>([]);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const active = JSON.stringify(rows.filter(row => row.activeWorkers)
    .map(row => [row.meta.id, row.activeWorkers?.map(({ id, state }) => [id, state])]).sort());
  useEffect(() => {
    const refresh = () => setVersion(value => value + 1);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  useEffect(() => {
    let current = true;
    setBusy(true);
    scan().then(
      result => { if (current) { setFiles(result); setError(""); setBusy(false); } },
      reason => { if (current) { setError(message(reason)); setBusy(false); } },
    );
    return () => { current = false; };
  }, [active, scan, version]);
  return (
    <section aria-label="Files that several threads change" className="pb-3 text-xs">
      <div className="flex items-center justify-between gap-2 text-muted-foreground">
        <span>{busy ? "Comparing the threads’ files…" : error ? "Could not compare the files" : files.length ? "Threads that change the same files" : "No two threads change the same file"}</span>
        <button type="button" className="rounded-lg border px-2 py-1 hover:bg-muted" disabled={busy} onClick={() => setVersion(value => value + 1)}>Compare again</button>
      </div>
      {error && <p role="alert" className="mt-1 break-words text-destructive">{error}</p>}
      {!error && files.map(file => (
        <div key={JSON.stringify([file.path, file.threads])} className="mt-2 rounded-xl border bg-foreground/[0.03] p-3">
          <strong>{file.contract ? "Shared contract" : "Shared file"}</strong>
          <code className="ml-2 break-all">{file.path}</code>
          <div className="mt-2 flex flex-wrap gap-2">
            {file.threads.map(thread => <button key={JSON.stringify([thread.id, thread.title])} className="text-left underline underline-offset-2" onClick={() => onOpen(thread.id)}>{thread.title}</button>)}
          </div>
        </div>
      ))}
    </section>
  );
}

export function ThreadTools({ tool, scan, rows, onClose, onOpen, onAnswer, onSkip }: Props) {
  const inbox = tool === "inbox";
  // The numbers before the options work at once.
  const box = useRef<HTMLDivElement>(null);
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent ref={box} initialFocus={() => box.current?.querySelector<HTMLElement>("fieldset") ?? true} className={cn("flex max-h-[85vh] w-[min(42rem,95vw)] flex-col overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-xl", inbox && "top-[12dvh] max-h-[80dvh] translate-y-0 max-sm:inset-x-0 max-sm:top-auto max-sm:bottom-0 max-sm:w-full max-sm:max-h-[88dvh] max-sm:translate-x-0 max-sm:rounded-b-none max-sm:pb-[env(safe-area-inset-bottom)]")}>
        <header className="flex items-center justify-between px-5 pt-4">
          <DialogTitle className="font-heading text-lg font-semibold">{inbox ? "Waiting for you" : "Files that several threads change"}</DialogTitle>
          <DialogClose aria-label="Close" className="grid size-8 place-items-center rounded-lg hover:bg-muted pointer-coarse:size-10"><IconX className="size-4" /></DialogClose>
        </header>
        <div className="thin-scrollbar overflow-auto">
          {inbox ? <div className="flex flex-col gap-4 px-5 pt-3 pb-5 max-sm:px-3">
              <OneByOne rows={rows} onOpen={onOpen} onAnswer={onAnswer} onSkip={onSkip} onClose={onClose} />
            </div> :
            scan && <div className="p-5"><ConflictList rows={rows} scan={scan} onOpen={onOpen} /></div>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
