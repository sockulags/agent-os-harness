import { message } from "@/lib/utils";
import { useEffect, useState } from "react";
import { IconBrandGithub, IconChevronRight, IconFolder, IconX } from "@tabler/icons-react";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { Api } from "../api";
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
const latest = (rows: ThreadRow[]) => rows.reduce((newest, row) => (row.lastActivity ?? "") > (newest.lastActivity ?? "") ? row : newest).meta.id;

export function ProjectGit({ api, rows, restore, onPrepare }: Props) {
  const [selected, select] = useState<string | null>(() => restore ? read(key) || null : null);
  const [view, setView] = useState<ThreadView>();
  const [error, setError] = useState("");
  const projects = new Map<string, ThreadRow[]>();
  for (const row of rows) {
    const path = projectPath(row);
    if (!path || row.meta.archived) continue;
    const entries = projects.get(path) ?? [];
    entries.push(row);
    projects.set(path, entries);
  }
  useEffect(() => {
    if (restore) write(key, selected ?? "");
    setError("");
    setView(undefined);
    if (!selected) return;
    let active = true;
    const token = crypto.randomUUID();
    const release = () => { void api.closeGitReview?.(token).catch(() => undefined); };
    const load = api.gitReviewView ? api.gitReviewView(selected, token) : api.threadView(selected);
    load.then(next => {
      if (!active) { release(); return; }
      if (next.meta.archived || next.meta.id !== selected || !next.meta.project) {
        setError("This folder is no longer available.");
      } else setView(next);
    }, e => { if (active) setError(message(e)); });
    return () => { active = false; release(); };
  }, [selected, api, restore]);

  if (!api.gitProject) return null;
  // The threads come a moment later. Their row has its place, so that nothing under it moves.
  if (!projects.size && !selected) return <div className="h-8 pointer-coarse:h-10" aria-hidden />;
  const close = () => select(null);
  return <>
    <button type="button" onClick={() => select(projects.size === 1 ? latest([...projects.values()][0]!) : "")}
      className="flex h-8 pointer-coarse:h-10 w-full items-center gap-1.5 rounded-lg px-2 text-sm pointer-coarse:text-base text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground">
      <IconBrandGithub className="size-4 shrink-0" />Pull requests and issues
    </button>
    {selected !== null && !view && <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className="max-h-[80vh] w-[min(28rem,94vw)] overflow-auto rounded-2xl border bg-popover p-4 shadow-xl">
        <header className="mb-2 flex items-center justify-between">
          <DialogTitle className="font-semibold">Pull requests and issues</DialogTitle>
          <DialogClose aria-label="Close folders" render={<Button size="icon-sm" variant="ghost" />}><IconX /></DialogClose>
        </header>
        {selected && !error && <p role="status" className="px-2 py-3 text-sm text-muted-foreground">Asking GitHub…</p>}
        {error && <p role="alert">{error}</p>}
        {(!selected || error) && <ul>
          {Array.from(projects, ([path, entries]) => (
            <li key={path}>
              <button type="button" title={path} className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-foreground/5 pointer-coarse:min-h-12" onClick={() => select(latest(entries))}>
                <IconFolder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{folderName(path)}</span>
                <span className="max-w-[45%] truncate text-xs text-muted-foreground">{path.slice(0, -folderName(path).length).replace(/[\\/]$/, "")}</span>
                <IconChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              </button>
            </li>
          ))}
        </ul>}
      </DialogContent>
    </Dialog>}
    {view && view.meta.id === selected && <GitView
      api={api} view={view} src={api.mediaSrc} standalone={close}
      prepare={text => {
        appendDraft(view.meta.id, text);
        close();
        onPrepare(view.meta.id);
      }}
      send={async text => {
        await api.sendMessage(view.meta.id, text, []);
        return true;
      }}
    />}
  </>;
}
