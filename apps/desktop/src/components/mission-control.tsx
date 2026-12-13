import { IconArrowUpRight, IconSearch, IconX } from "@tabler/icons-react";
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

export type MissionView = "overview" | "inbox";

interface Props {
  view: MissionView;
  onView(view: MissionView): void;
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

export function MissionControl({ view, onView, scan, rows, onClose, onOpen, onAnswer }: Props) {
  const inbox = view === "inbox";
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const matches = rows.filter(({ meta, activeWorkers }) =>
    [meta.title, meta.project ?? "No project", meta.provider, meta.model,
      ...(activeWorkers ?? []).flatMap(worker => [worker.title ?? worker.id, worker.provider, worker.model])]
      .some(value => value?.toLowerCase().includes(term)),
  );

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="flex h-[min(46rem,90vh)] w-[min(54rem,95vw)] flex-col overflow-hidden rounded-2xl border bg-background text-foreground shadow-2xl">
        <header className="flex items-center justify-between gap-4 px-4 pt-4 sm:px-6">
          <DialogTitle className="font-heading text-xl font-semibold">Mission Control</DialogTitle>
          <DialogClose aria-label="Close overview" className="rounded-lg p-2 hover:bg-foreground/5"><IconX className="size-4" /></DialogClose>
        </header>
        <div className="mt-2 flex gap-5 border-b px-4 text-sm font-medium sm:px-6">
          <button type="button" aria-pressed={!inbox} onClick={() => onView("overview")} className="border-b-2 border-transparent py-2 text-muted-foreground aria-pressed:border-teal-600 aria-pressed:text-foreground">Overview</button>
          <button type="button" aria-pressed={inbox} onClick={() => onView("inbox")} className="border-b-2 border-transparent py-2 text-muted-foreground aria-pressed:border-teal-600 aria-pressed:text-foreground">Decision inbox</button>
        </div>
        <div hidden={!inbox} className="min-h-0 flex-1 overflow-y-auto bg-muted/40">
          <DecisionInbox rows={rows} onOpen={onOpen} onAnswer={onAnswer} />
        </div>
        <label hidden={inbox} className="relative mx-4 my-4 sm:mx-6">
          <IconSearch className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" aria-label="Search work" placeholder="Search threads, projects or agents" value={query} onChange={event => setQuery(event.target.value)}
            className="w-full rounded-xl border bg-muted/40 py-2 pr-3 pl-9 text-sm outline-none focus-visible:ring-2 focus-visible:ring-teal-600/60" />
        </label>
        <div hidden={inbox} className="thin-scrollbar overflow-y-auto px-4 pb-6 sm:px-6">
          {scan && <ConflictList scan={scan} onOpen={onOpen} rows={rows} />}
          {!matches.length && <p className="py-6 text-sm text-muted-foreground">{term ? "No matching work" : "No threads yet"}</p>}
          {Object.entries(sections).map(([status, label]) => {
            const group = matches.filter(row => row.status === status);
            if (!group.length) return null;
            return (
              <details key={status} open={status !== "done" || !!term} className="border-t py-1.5">
                <summary className="cursor-pointer py-2 text-xs font-semibold text-muted-foreground marker:text-muted-foreground/60">
                  <span className={status === "blocked" || status === "stuck" ? "text-red-800 dark:text-red-300" : undefined}>{label}</span>
                  <span className="ml-2 font-normal tabular-nums">{group.length}</span>
                </summary>
                {group.map(({ meta, questions, activeWorkers }) => (
                  <button type="button" key={meta.id} aria-label={meta.title} onClick={() => onOpen(meta.id)}
                    className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 rounded-xl px-3 py-2.5 text-left text-sm hover:bg-foreground/5 focus-visible:ring-2 sm:grid-cols-[minmax(0,1fr)_minmax(8rem,22%)_auto]">
                    <span className="min-w-0">
                      <strong className="block font-medium wrap-anywhere">{meta.title}</strong>
                      <span className="block break-all text-xs text-muted-foreground">{meta.project ?? "No project"}</span>
                    </span>
                    <span className="break-all text-xs text-muted-foreground max-sm:col-start-1">{meta.provider} {meta.model}</span>
                    <span className="flex items-center gap-2 text-xs text-muted-foreground max-sm:col-start-2 max-sm:row-start-1">
                      {questions > 0 && <span className="rounded-md bg-amber-500/10 px-2 py-1 font-medium text-amber-900 dark:text-amber-200">{questions} {questions === 1 ? "question" : "questions"}</span>}
                      <IconArrowUpRight className="size-4" />
                    </span>
                    {activeWorkers?.map(worker => (
                      <span key={worker.id} className="col-span-full flex flex-wrap items-baseline gap-x-3 border-l-2 border-teal-500/50 py-0.5 pl-3 text-xs text-muted-foreground">
                        <span className="wrap-anywhere text-foreground">{worker.title ?? worker.id}</span>
                        <span className="wrap-anywhere">{worker.provider} {worker.model}</span>
                        <span className="ml-auto font-medium">{worker.state}</span>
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
