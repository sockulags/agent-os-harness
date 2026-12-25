import { message } from "@/lib/utils";
import { useEffect, useState } from "react";
import { IconBrandGithub, IconX } from "@tabler/icons-react";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { Api } from "../api";
import type { ThreadRow } from "../contracts/ThreadRow";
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
    <button type="button" title="By folder" onClick={() => select("")}
      className="flex h-8 pointer-coarse:h-10 w-full items-center gap-1.5 rounded-lg px-2 text-sm pointer-coarse:text-base text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground">
      <IconBrandGithub className="size-4 shrink-0" />Pull requests and issues
    </button>
    {selected !== null && !view && <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className="max-h-[80vh] w-[min(28rem,94vw)] overflow-auto rounded-2xl border bg-popover p-4 shadow-xl">
        <header className="mb-2 flex items-center justify-between">
          <DialogTitle className="font-semibold">Pull requests and issues</DialogTitle>
          <DialogClose aria-label="Close folders" render={<Button size="icon-sm" variant="ghost" />}><IconX /></DialogClose>
        </header>
        {selected && !error && <p role="status">Opening folder…</p>}
        {error && <p role="alert">{error}</p>}
        {(!selected || error) && Array.from(projects, ([path, entries]) => (
          <section key={path} className="border-t py-2">
            <h3 title={path} className="truncate px-2 text-sm font-medium">{path}</h3>
            {entries.map(({ meta }) => (
              <button key={meta.id} className="block w-full truncate rounded-lg p-2 text-left text-sm text-muted-foreground hover:bg-foreground/5"
                onClick={() => select(meta.id)}>{meta.title}</button>
            ))}
          </section>
        ))}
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
