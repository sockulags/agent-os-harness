import { IconArrowLeft, IconLayoutSidebarRight, IconX } from "@tabler/icons-react";
import { type ReactNode, useState } from "react";

import type { Api } from "@/api";
import type { ThreadActions } from "@/components/thread-row";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle, useDialogMount } from "@/components/ui/dialog";
import type { ProjectList } from "@/contracts/ProjectList";
import type { ThreadRow } from "@/contracts/ThreadRow";
import type { ThreadView } from "@/contracts/ThreadView";
import { GLOW } from "@/lib/glass";
import { cn } from "@/lib/utils";
import { HandedOver } from "./HandedOver";
import { ProjectAway } from "./ProjectAway";
import { ProjectQuestions, type Answer } from "./ProjectQuestions";
import { ProjectPanel } from "./ProjectPanel";
import type { AnswerSource } from "./answerHistory";
export { useAnswerHistory } from "./answerHistory";

/** What a project adds to the page of one of its threads. */
export interface ProjectPlace {
  /** The way back to the project, before the title. */
  back?: ReactNode;
  /** The project's name, over the title where the way back has no room for it. */
  home?: string;
  /** The project's threads, repositories and memory, beside the chat. */
  side?(work: ReactNode): ReactNode;
  /** What happened since the last visit and the threads' open questions, after the chat's last message.
   * `onNavigate` says that the chat shows something else than its end. */
  questions?(onNavigate: () => void, answer: Answer): ReactNode;
  squad?: import("./squad/Squad").Source;
  history?: AnswerSource;
  /** Opens another of the project's threads. */
  open?(id: string): void;
  /** Said over the composer. */
  notice?: ReactNode;
}

export function projectPlace(api: Api, list: ProjectList | null, view: ThreadView | null, rows: ThreadRow[], actions: ThreadActions, answer: Answer): ProjectPlace | undefined {
  const member = view?.meta.member;
  if (!member) return undefined;
  const project = list?.projects.find(({ id }) => id === member.project);
  if (!list || !project) return undefined;
  if (!member.chat) return {
    questions: () => <HandedOver project={project} view={view} rows={rows} onOpen={actions.open} />,
    home: project.name,
    back: (
      <Button size="xs" variant="ghost" className="h-7 max-w-40 min-w-0 shrink-0 rounded-lg px-1.5 text-muted-foreground pointer-coarse:h-10" title={`Back to ${project.name}`} aria-label={`Back to ${project.name}`} onClick={() => actions.open(project.chat)}>
        <IconArrowLeft className="size-4" /><span className="truncate @max-[34rem]:hidden">{project.name}</span>
      </Button>
    ),
  };
  const members = rows.filter((row) => row.meta.member?.project === project.id && row.meta.id !== project.chat);
  const questions = (reply: Answer) => <ProjectQuestions rows={members} onOpen={actions.open} onAnswer={reply} onSkip={api.dismissCard} />;
  const last = view.items.at(-1);
  const toldAt = last?.type === "agent" ? last.at ?? undefined : undefined;
  return {
    open: actions.open,
    squad: { api, id: project.id, name: project.name, rows: members, open: actions.open },
    // The chat's own row comes with the others, so before that nobody knows which threads there are.
    side: rows.some((row) => row.meta.id === project.chat) ? (work) => <ProjectPanel api={api} project={project} rows={members} actions={actions} work={work} /> : () => <div />,
    history: { project: project.id, members, answer, load: api.projectAnswers },
    questions: (onNavigate, reply) => api.visitProject
      ? <ProjectAway key={project.id} visit={api.visitProject} project={project.id} rows={members} toldAt={toldAt} onOpen={actions.open} onNavigate={onNavigate}>{questions(reply)}</ProjectAway>
      : questions(reply),
    notice: project.paused ? (
      <p role="status" className="px-3 text-xs text-muted-foreground">This project came with a backup. Write something and its agent goes on.</p>
    ) : project.ownTurns >= list.turnLimit && (
      <p role="status" className="px-3 text-xs text-muted-foreground">The agent has taken {project.ownTurns} turns by itself since you last wrote. Write something and it goes on with news from the threads.</p>
    ),
  };
}

/** The same side as a sheet, where there is no room for it beside the chat. */
export function ProjectSheet({ name, children, className }: { name: string; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const mounted = useDialogMount(open);
  return (
    <>
      <Button size="xs" variant="ghost" className={`h-7 rounded-lg px-1.5 text-muted-foreground [&_svg]:size-4 pointer-coarse:h-10 ${className ?? ""}`} aria-label="Project threads and files" title="The project’s threads and files" onClick={() => setOpen(true)}>
        <IconLayoutSidebarRight className="size-4" />Project
      </Button>
      {mounted && (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className={cn("top-0 right-0 left-auto flex h-full w-[min(22rem,100vw)] translate-x-0 translate-y-0 flex-col border-l bg-background text-foreground shadow-xl", GLOW)}>
            <div className="flex h-12 shrink-0 items-center justify-between pr-1.5 pl-4 pointer-coarse:pr-0.5">
              <DialogTitle className="truncate text-sm">{name}</DialogTitle>
              <DialogClose aria-label="Close project" render={<Button size="icon-sm" variant="ghost" />}><IconX /></DialogClose>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-1.5">{children}</div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
