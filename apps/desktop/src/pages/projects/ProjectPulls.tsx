import { IconChevronRight, IconExternalLink, IconGitPullRequest } from "@tabler/icons-react";
import { useEffect, useState } from "react";

import type { Api } from "@/api";
import type { RepositoryPulls } from "@/contracts/RepositoryPulls";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { cn } from "@/lib/utils";
import { projectPath } from "@/lib/project";
import { needsWork } from "../checks";
import { GitWindow, latest } from "../ProjectGit";
import { expandPull } from "../PullReview";

/** What GitHub said last, so coming back to the project does not start from nothing. */
const known = new Map<string, RepositoryPulls[]>();

/** The project's open pull requests, in every repository. GitHub answers slowly, so the row has its place from the start and fills in the state. */
export function ProjectPulls({ api, project, rows, onOpen }: { api: Api; project: string; rows: ThreadRow[]; onOpen(thread: string): void }) {
  const [found, setFound] = useState(() => known.get(project));
  const [open, setOpen] = useState(false);
  const [thread, setThread] = useState<string | null>(null);
  const { projectPulls } = api;
  // A thread that ends may have opened or merged one.
  const ended = rows.filter(({ status }) => status !== "running" && status !== "queued").map(({ meta, lastActivity }) => meta.id + lastActivity).join();
  useEffect(() => {
    let current = true;
    projectPulls?.(project).then((next) => {
      known.set(project, next);
      if (current) setFound(next);
    }, () => undefined);
    return () => { current = false; };
  }, [projectPulls, project, ended]);
  const pulls = (found?.flatMap((repository) => repository.pulls.map((pull) => ({ ...pull, repository }))) ?? []).sort((a, b) => Number(needsWork(b)) - Number(needsWork(a)));
  const failed = pulls.filter(needsWork).length;
  const silent = found?.filter(({ problem }) => problem) ?? [];
  const several = new Set(pulls.map(({ repository }) => repository.path)).size > 1;
  return (
    <section aria-label="Open pull requests">
      <button type="button" aria-expanded={open} disabled={!pulls.length && !silent.length} className="flex min-h-8 w-full items-center gap-1.5 rounded-lg px-2.5 text-left text-sm enabled:hover:bg-foreground/[0.035] pointer-coarse:min-h-10" onClick={() => setOpen(!open)}>
        <span className="flex-1">Pull requests</span>
        {failed > 0 && <span className="text-xs font-medium text-red-700 dark:text-red-300">{failed} {failed === 1 ? "needs work" : "need work"}</span>}
        {found && <span className="text-xs text-muted-foreground">{!pulls.length ? silent.length ? "No answer" : "None open" : failed > 0 ? `· ${pulls.length} open` : `${pulls.length} open`}</span>}
        <IconChevronRight className={cn("-mr-1 size-3.5 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden />
      </button>
      {open && <><ul className="flex flex-col">
        {pulls.map(({ number, title, blocked, url, repository }) => {
          const threads = rows.filter((row) => projectPath(row) === repository.path);
          const body = <>
            <IconGitPullRequest className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground", needsWork({ blocked }) && "text-red-700 dark:text-red-300")} aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 text-sm leading-5 wrap-anywhere">{title}</span>
              <span className="block truncate text-xs text-muted-foreground"><span className={cn(needsWork({ blocked }) && "text-red-700 dark:text-red-300")}>{blocked ?? "Ready to merge"}</span>{several && ` · ${repository.name}`}</span>
            </span>
          </>;
          const look = "flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-foreground/[0.035] pointer-coarse:py-2.5";
          return (
            <li key={url}>
              {/* Its checks and changes are read through a thread in the same folder. Without one there is GitHub. */}
              {threads.length > 0
                ? <button type="button" title={`#${number} in ${repository.name}`} className={look} onClick={() => { const id = latest(threads); expandPull(id, repository.repository, number); setThread(id); }}>{body}</button>
                : <a href={url} target="_blank" rel="noreferrer" title={`Open #${number} on GitHub`} className={look}>{body}<IconExternalLink className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden /></a>}
            </li>
          );
        })}
      </ul>
      {silent.map(({ path, name, problem }) => <p key={path} title={problem ?? undefined} className="px-2.5 text-xs text-muted-foreground">GitHub did not answer for {name}.</p>)}</>}
      {thread && <GitWindow api={api} thread={thread} onClose={() => setThread(null)} onPrepare={onOpen} />}
    </section>
  );
}
