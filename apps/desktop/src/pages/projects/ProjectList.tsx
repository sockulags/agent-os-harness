import { IconPlus } from "@tabler/icons-react";

import { isLater } from "@/lib/later";
import { needsLook, questionCount } from "@/lib/needs";
import { Asks, Mark } from "@/components/thread-row";
import { statusText } from "@/components/thread-status";
import type { Project } from "@/contracts/Project";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { SELECTED } from "@/lib/glass";
import { cn } from "@/lib/utils";

interface Props {
  projects: Project[];
  rows: ThreadRow[];
  /** The open thread. Its project is marked, also when it is not the chat. */
  current: string | null;
  onOpen(chat: string): void;
  onNew?(): void;
}

/** The projects by name, and what each asks. Their threads show inside each project. */
export function ProjectList({ projects, rows, current, onOpen, onNew }: Props) {
  if (!projects.length && !onNew) return null;
  const open = rows.find((row) => row.meta.id === current)?.meta.member?.project;
  return (
    <section className="pb-3" aria-label="Projects">
      {projects.length > 0 && <h2 className="flex items-center gap-2 px-2.5 py-1.5 text-xs font-medium text-muted-foreground">
        Projects
        {onNew && (
          <button type="button" aria-label="New project" title="New project" onClick={onNew}
            className="-mr-1 ml-auto grid size-5 pointer-coarse:-mr-3 pointer-coarse:size-10 place-items-center rounded-md transition-colors hover:bg-foreground/10 hover:text-foreground">
            <IconPlus className="size-3.5" />
          </button>
        )}
      </h2>}
      {!projects.length && <button type="button" onClick={onNew} className="flex h-8 w-full items-center gap-1.5 rounded-lg px-2 text-left text-sm text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground pointer-coarse:h-10">
        <IconPlus className="size-4 shrink-0" />New project
      </button>}
      <ul className="flex flex-col gap-px">
        {projects.map((project) => {
          const members = rows.filter((row) => row.meta.member?.project === project.id);
          const waiting = questionCount(members);
          const asks = members.find((row) => row.status === "waiting" && !isLater(row)) ?? members.find(needsLook);
          // One put off is still here, so the project still says what it is.
          const later = asks ? undefined : members.find(isLater);
          const said = asks ?? later;
          const chat = members.find((row) => row.meta.id === project.chat);
          const shown = open === project.id;
          return (
            <li key={project.id}>
              <button type="button" title={project.about || project.name} aria-current={shown} onClick={() => onOpen(project.chat)}
                className={cn("flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 pointer-coarse:py-2.5 text-left text-sm leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  shown ? cn(SELECTED, "relative before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-teal-600 dark:before:bg-teal-300") : "hover:bg-black/[0.035] dark:hover:bg-white/[0.05]")}>
                <span className="min-w-0 flex-1">
                  <span className={cn("block truncate", asks && "font-medium")}>{project.name}</span>
                  {/* Its questions are answered in the project, so the project says what they are. */}
                  {said && <span className="line-clamp-2 text-xs leading-4 font-normal wrap-anywhere text-muted-foreground">{later && "For later · "}{statusText(said, 0)}</span>}
                </span>
                <span className="flex h-4 shrink-0 items-center empty:hidden">
                  {waiting > 0
                    ? <Asks count={waiting} label={`${waiting} waiting for you`} />
                    : asks ? <Mark row={asks} current={false} />
                    : chat && <Mark row={chat} current={chat.meta.id === current} />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
