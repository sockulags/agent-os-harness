import { IconPlus } from "@tabler/icons-react";

import { waitingCount } from "@/components/attention";
import type { Project } from "@/contracts/Project";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { cn } from "@/lib/utils";

const count = (rows: ThreadRow[], ...statuses: ThreadRow["status"][]) => rows.filter(({ status }) => statuses.includes(status)).length;

/** What a project is at, in a few words. */
export function projectState(rows: ThreadRow[]): string {
  const waiting = waitingCount(rows);
  const stuck = count(rows, "stuck");
  const working = count(rows, "running", "queued");
  return [
    waiting && `${waiting} waiting for you`,
    stuck && `${stuck} stopped on a problem`,
    working && `${working} working`,
  ].filter(Boolean).join(" · ") || "Nothing going on";
}

/** The projects on a screen with no room for the sidebar, one tap away. */
export function ProjectCards({ projects, rows, onOpen, onNew }: { projects: Project[]; rows: ThreadRow[]; onOpen(chat: string): void; onNew?(): void }) {
  if (!projects.length && !onNew) return null;
  return (
    <section aria-label="Projects" className="mx-auto w-full max-w-3xl px-5 pb-8">
      <div className="flex items-center justify-between px-1 pb-1">
        <h2 className="text-xs font-medium text-muted-foreground">Projects</h2>
        {onNew && <button type="button" className="flex min-h-10 items-center gap-1 px-1 text-xs text-muted-foreground" onClick={onNew}><IconPlus className="size-3.5" />New project</button>}
      </div>
      <ul className="flex flex-col gap-2">
        {projects.map((project) => {
          const members = rows.filter((row) => row.meta.member?.project === project.id);
          const urgent = waitingCount(members) > 0;
          return (
            <li key={project.id}>
              <button type="button" onClick={() => onOpen(project.chat)}
                className="flex min-h-14 w-full items-center gap-3 rounded-xl border bg-background/70 px-4 py-2 text-left">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{project.name}</span>
                  <span className={cn("block truncate text-xs text-muted-foreground", urgent && "text-amber-800 dark:text-amber-300")}>{projectState(members)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
