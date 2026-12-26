import { message } from "@/lib/utils";
import { type ReactNode, useEffect, useState } from "react";
import { IconBrandGithub, IconChevronRight, IconFolder, IconX } from "@tabler/icons-react";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { Api } from "../api";
import type { OpenPull } from "../contracts/OpenPull";
import type { RepositoryPulls } from "../contracts/RepositoryPulls";
import type { ThreadRow } from "../contracts/ThreadRow";
import { folderName } from "@/components/thread-row";
import { projectPath } from "@/lib/project";
import type { ThreadView } from "../contracts/ThreadView";
import { GitView } from "./GitView";
import { appendDraft } from "./ThreadNavigation";
import { read, write } from "./localDraft";

type Props = {
  api: Api;
  rows: ThreadRow[];
  restore: boolean;
  onPrepare(id: string): void;
};

const key = "harness.projectGit";

/** The folder's newest thread, which gets what the user writes about its pull requests. */
export const latest = (rows: ThreadRow[]) => rows.reduce((newest, row) => (row.lastActivity ?? "") > (newest.lastActivity ?? "") ? row : newest).meta.id;

/** Something in it failed, so it cannot go on by itself. */
export const needsWork = ({ blocked }: Pick<OpenPull, "blocked">) => blocked === "Checks failed" || blocked === "Merge conflicts";

const missing = "This folder is no longer available.";

/** A folder's pull requests, read through one of its threads. Until they are here it shows `children`, or that they are on their way. */
export function GitWindow({ api, thread, onClose, onPrepare, children }: { api: Api; /** Nothing is chosen yet without one. */ thread: string; onClose(): void; onPrepare(id: string): void; children?: ReactNode }) {
  const [view, setView] = useState<ThreadView>();
  const [error, setError] = useState("");
  useEffect(() => {
    setError("");
    setView(undefined);
    if (!thread) return;
    let active = true;
    const token = crypto.randomUUID();
    const release = () => { void api.closeGitReview?.(token).catch(() => undefined); };
    const load = api.gitReviewView ? api.gitReviewView(thread, token) : api.threadView(thread);
    load.then(next => {
      if (!active) { release(); return; }
      if (next.meta.archived || next.meta.id !== thread || !next.meta.project) setError(missing);
      else setView(next);
    }, e => { if (active) setError(message(e)); });
    return () => { active = false; release(); };
  }, [thread, api]);
  if (view && view.meta.id === thread) return <GitView
    api={api} view={view} src={api.mediaSrc} standalone={onClose}
    prepare={text => {
      appendDraft(view.meta.id, text);
      onClose();
      onPrepare(view.meta.id);
    }}
    send={async text => {
      await api.sendMessage(view.meta.id, text, []);
      return true;
    }}
  />;
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[80vh] w-[min(28rem,94vw)] overflow-auto rounded-2xl border bg-popover p-4 shadow-xl">
        <header className="mb-2 flex items-center justify-between">
          <DialogTitle className="font-semibold">Pull requests and issues</DialogTitle>
          <DialogClose aria-label="Close folders" render={<Button size="icon-sm" variant="ghost" />}><IconX /></DialogClose>
        </header>
        {thread && !error && <p role="status" className="px-2 py-3 text-sm text-muted-foreground">Asking GitHub…</p>}
        {error && <p role="alert">{error}</p>}
        {(!thread || error) && children}
      </DialogContent>
    </Dialog>
  );
}

/** How many are open, and first of all whether one needs work. */
function State({ found }: { found?: RepositoryPulls }) {
  if (!found || found.problem) return null;
  const failed = found.pulls.filter(needsWork).length;
  return <span className="shrink-0 text-xs text-muted-foreground">
    {failed > 0 && <span className="font-medium text-red-700 dark:text-red-300">{failed} {failed === 1 ? "needs work" : "need work"} · </span>}
    {found.pulls.length ? `${found.pulls.length} open` : "None open"}
  </span>;
}

export function ProjectGit({ api, rows, restore, onPrepare }: Props) {
  const [selected, select] = useState<string | null>(() => restore ? read(key) || null : null);
  const projects = new Map<string, ThreadRow[]>();
  for (const row of rows) {
    const path = projectPath(row);
    if (!path || row.meta.archived) continue;
    const entries = projects.get(path) ?? [];
    entries.push(row);
    projects.set(path, entries);
  }
  // The path only helps to tell two folders with the same name apart.
  const names = [...projects.keys()].map(folderName);
  const twins = new Set(names.filter((name, index) => names.indexOf(name) !== index));
  // Which folder to open is easier to say with what is in each.
  const [pulls, setPulls] = useState<Record<string, RepositoryPulls>>({});
  const choosing = selected === "";
  const newest = [...projects.values()].map(latest).join(" ");
  const { folderPulls } = api;
  useEffect(() => {
    if (!choosing || !newest || !folderPulls) return;
    let current = true;
    folderPulls(newest.split(" ")).then((found) => { if (current) setPulls(found); }, () => undefined);
    return () => { current = false; };
  }, [choosing, newest, folderPulls]);
  useEffect(() => { if (restore) write(key, selected ?? ""); }, [selected, restore]);

  if (!api.gitProject) return null;
  // The threads come a moment later. Their row has its place, so that nothing under it moves.
  if (!projects.size && !selected) return <div className="h-8 pointer-coarse:h-10" aria-hidden />;
  return <>
    <button type="button" onClick={() => select(projects.size === 1 ? latest([...projects.values()][0]!) : "")}
      className="flex h-8 pointer-coarse:h-10 w-full items-center gap-1.5 rounded-lg px-2 text-sm pointer-coarse:text-base text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground">
      <IconBrandGithub className="size-4 shrink-0" />Pull requests and issues
    </button>
    {selected !== null && <GitWindow api={api} thread={selected} onClose={() => select(null)} onPrepare={onPrepare}>
      <ul>
        {Array.from(projects, ([path, entries]) => (
          <li key={path}>
            <button type="button" title={path} className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-foreground/5 pointer-coarse:min-h-12" onClick={() => select(latest(entries))}>
              <IconFolder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{folderName(path)}</span>
              {twins.has(folderName(path)) && <span className="max-w-[45%] truncate text-xs text-muted-foreground">{path.slice(0, -folderName(path).length).replace(/[\\/]$/, "")}</span>}
              <State found={pulls[latest(entries)]} />
              <IconChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </GitWindow>}
  </>;
}
