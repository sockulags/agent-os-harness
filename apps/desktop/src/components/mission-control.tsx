import { IconArrowUpRight, IconX } from "@tabler/icons-react";
import type { PathConflict } from "../contracts/PathConflict";
import { useEffect, useState } from "react";

import type { ThreadRow } from "../contracts/ThreadRow";
import type { ThreadStatus } from "../contracts/ThreadStatus";
import { DecisionInbox } from "./decision-inbox";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "./ui/dialog";

const sections = {
  waiting: "Waiting for you",
  blocked: "Blocked",
  stuck: "Needs attention",
  running: "In progress",
  done: "Done",
} satisfies Record<ThreadStatus, string>;

interface Props {
  scan?: () => Promise<PathConflict[]>;
  rows: ThreadRow[];
  onClose(): void;
  onOpen(id: string): void;
  onAnswer(thread: string, card: string, answer: string): Promise<void>;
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
      reason => { if (current) { setError(String(reason)); setBusy(false); } },
    );
    return () => { current = false; };
  }, [active, scan, version]);
  return (
    <section aria-label="Overlapping files" className="pb-3 text-xs">
      <div className="flex items-center justify-between gap-2 text-muted-foreground">
        <span>{busy ? "Comparing active checkouts…" : error ? "Comparison unavailable" : files.length ? "Potential conflicts" : "No overlapping files detected"}</span>
        <button type="button" className="rounded-lg border px-2 py-1 hover:bg-muted" disabled={busy} onClick={() => setVersion(value => value + 1)}>Rescan files</button>
      </div>
      {error && <p role="alert" className="mt-1 break-words text-destructive">{error}</p>}
      {!error && files.map(file => (
        <div key={JSON.stringify([file.path, file.threads])} className="mt-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
          <strong className="text-amber-800 dark:text-amber-300">{file.contract ? "Shared contract" : "Shared file"}</strong>
          <code className="ml-2 break-all">{file.path}</code>
          <div className="mt-2 flex flex-wrap gap-2">
            {file.threads.map(thread => <button key={JSON.stringify([thread.id, thread.title])} className="text-left underline underline-offset-2" onClick={() => onOpen(thread.id)}>{thread.title}</button>)}
          </div>
        </div>
      ))}
    </section>
  );
}

export function MissionControl({ scan, rows, onClose, onOpen, onAnswer }: Props) {
  const [inbox, setInbox] = useState(false);
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const matches = rows.filter(({ meta, activeWorkers }) =>
    [meta.title, meta.project ?? "No project", meta.provider, meta.model,
      ...(activeWorkers ?? []).flatMap(worker => [worker.title ?? worker.id, worker.provider, worker.model])]
      .some(value => value?.toLowerCase().includes(term)),
  );

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[85vh] w-[min(60rem,94vw)] flex-col overflow-hidden rounded-2xl border bg-background text-foreground shadow-2xl">
        <header className="flex items-center justify-between gap-4 px-6 pt-5">
          <DialogTitle className="font-heading text-xl font-semibold">Mission Control</DialogTitle>
          <DialogClose aria-label="Close overview" className="rounded-lg p-2 hover:bg-foreground/5"><IconX className="size-4" /></DialogClose>
        </header>
        <div className="mx-6 mt-3 flex gap-4 text-sm">
          <button type="button" aria-pressed={!inbox} onClick={() => setInbox(false)} className="border-b-2 border-transparent py-2 text-muted-foreground aria-pressed:border-teal-600 aria-pressed:text-foreground">Overview</button>
          <button type="button" aria-pressed={inbox} onClick={() => setInbox(true)} className="border-b-2 border-transparent py-2 text-muted-foreground aria-pressed:border-teal-600 aria-pressed:text-foreground">Decision inbox</button>
        </div>
        <div hidden={!inbox} className="min-h-0 overflow-y-auto">
          <DecisionInbox rows={rows} onOpen={onOpen} onAnswer={onAnswer} />
        </div>
        <input hidden={inbox} type="search" aria-label="Search work" placeholder="Search threads, projects or agents" value={query} onChange={event => setQuery(event.target.value)} className="mx-6 my-4 rounded-lg border bg-transparent px-3 py-2 text-sm" />
        <div hidden={inbox} className="thin-scrollbar overflow-y-auto px-6 pb-6">
          {scan && <ConflictList scan={scan} onOpen={onOpen} rows={rows} />}
          {!matches.length && <p className="py-6 text-sm text-muted-foreground">{term ? "No matching work" : "No threads yet"}</p>}
          {Object.entries(sections).map(([status, label]) => {
            const group = matches.filter(row => row.status === status);
            if (!group.length) return null;
            return (
              <details key={status} open={status !== "done" || !!term} className="border-t py-2">
                <summary className="cursor-pointer py-2 text-sm font-semibold">{label} <span className="ml-1 text-muted-foreground">{group.length}</span></summary>
                {group.map(({ meta, questions, activeWorkers }) => (
                  <button type="button" key={meta.id} aria-label={meta.title} onClick={() => onOpen(meta.id)}
                    className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 rounded-xl p-3 text-left text-sm hover:bg-foreground/5 focus-visible:ring-2 sm:grid-cols-[minmax(0,1fr)_minmax(8rem,30%)_auto]">
                    <span className="min-w-0">
                      <strong className="block break-words font-medium">{meta.title}</strong>
                      <span className="block break-all text-xs text-muted-foreground">{meta.project ?? "No project"}</span>
                    </span>
                    <span className="break-all text-xs max-sm:col-start-1">{meta.provider} {meta.model}</span>
                    <span className="flex items-center gap-2 text-xs text-teal-700 max-sm:col-start-2 max-sm:row-start-1 dark:text-teal-300">
                      {questions > 0 && <span>{questions} {questions === 1 ? "question" : "questions"}</span>}
                      <IconArrowUpRight className="size-4" />
                    </span>
                    {activeWorkers?.map(worker => (
                      <span key={worker.id} className="col-span-full mt-1 border-l-2 border-teal-500/50 pl-3 text-xs text-muted-foreground">
                        {worker.title ?? worker.id} · {worker.provider} {worker.model} · {worker.state}
                      </span>
                    ))}
                  </button>
                ))}
              </details>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
