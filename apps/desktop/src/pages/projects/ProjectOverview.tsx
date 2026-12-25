import { IconChevronRight, IconX } from "@tabler/icons-react";
import { type RefObject, useEffect, useRef, useState } from "react";

import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle, useDialogMount } from "@/components/ui/dialog";
import type { Project } from "@/contracts/Project";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { WINDOW } from "@/lib/glass";
import { cn, message } from "@/lib/utils";
import { ProjectFiles, type useProjectFiles } from "./ProjectFiles";
import { About, Memory, Repositories, type Source } from "./ProjectPanel";
import { ProjectSchedules, type useProjectSchedules } from "./ProjectSchedules";

/** What the side beside the chat leads to. */
export type OverviewPart = "Repositories" | "Schedules" | "Memory";

interface Props {
  open: boolean;
  /** The part to show first. */
  start: OverviewPart | null;
  onOpenChange(open: boolean): void;
  api: Source;
  project: Project;
  rows: ThreadRow[];
  files: ReturnType<typeof useProjectFiles>;
  schedules: ReturnType<typeof useProjectSchedules>;
  onOpen(thread: string): void;
}

/** The exact words the agent gets, so nothing it works from is hidden. */
function Told({ read, project }: { read: NonNullable<Source["projectPrompt"]>; project: string }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <details className="group px-2.5 md:col-span-2 text-xs text-muted-foreground" onToggle={(event) => {
      if (event.currentTarget.open) read(project).then((found) => { setText(found); setError(null); }, (failure: unknown) => setError(message(failure)));
    }}>
      <summary className="flex min-h-7 cursor-pointer list-none items-center gap-1 hover:text-foreground pointer-coarse:min-h-10 [&::-webkit-details-marker]:hidden">
        <IconChevronRight className="size-3.5 shrink-0 transition-transform group-open:rotate-90" />Everything the agent is told
      </summary>
      {text && <p className="mt-1 rounded-lg bg-foreground/[0.04] p-3 leading-relaxed whitespace-pre-wrap wrap-anywhere">{text}</p>}
      {error && <ErrorText className="text-xs">{error}</ErrorText>}
    </details>
  );
}

/** Lives inside the dialog, so it runs once the parts are in the page. */
function StartAt({ part, body }: { part: OverviewPart; body: RefObject<HTMLDivElement | null> }) {
  useEffect(() => {
    body.current?.querySelector(`[aria-label="${part}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [part, body]);
  return null;
}

/** All that a project has, in one place to look through, change and remove. */
export function ProjectOverview({ open, start, onOpenChange, api, project, rows, files, schedules, onOpen }: Props) {
  const [editing, setEditing] = useState(false);
  const mounted = useDialogMount(open);
  const body = useRef<HTMLDivElement>(null);
  if (!mounted) return null;
  const go = (thread: string) => {
    onOpenChange(false);
    onOpen(thread);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent initialFocus={body} data-edit={editing || undefined} className={cn("flex max-h-[min(46rem,calc(100vh-4rem))] w-[min(64rem,calc(100vw-4rem))] flex-col overflow-hidden rounded-2xl text-foreground max-md:size-full max-md:max-h-none max-md:rounded-none", WINDOW, "bg-popover dark:bg-popover")}>
        <div className="flex shrink-0 items-start justify-between gap-2 border-b py-4 pr-3 pl-2.5 pointer-coarse:pr-1">
          <DialogTitle className="sr-only">Project overview</DialogTitle>
          <div className="min-w-0 flex-1"><About api={api} project={project} /></div>
          <Button variant="ghost" size="xs" className="hidden text-muted-foreground pointer-coarse:-mt-2 pointer-coarse:inline-flex pointer-coarse:min-h-10" aria-pressed={editing} onClick={() => setEditing(!editing)}>{editing ? "Done" : "Edit"}</Button>
          <DialogClose aria-label="Close the overview" title="Close (Esc)" className="grid size-6 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground pointer-coarse:-mt-2 pointer-coarse:size-10"><IconX className="size-4" /></DialogClose>
        </div>
        <div ref={body} tabIndex={-1} className="thin-scrollbar grid min-h-0 flex-1 content-start gap-x-8 gap-y-6 overflow-y-auto px-2.5 pt-5 pb-6 outline-none md:grid-cols-2">
          {start && <StartAt part={start} body={body} />}
          <div className="flex min-w-0 flex-col gap-6">
            {api.projectFiles && <ProjectFiles api={api} project={project.id} known={files} rows={rows} onOpen={go} managed />}
            <Repositories api={api} project={project} />
          </div>
          <div className="flex min-w-0 flex-col gap-6">
            {api.automations && <ProjectSchedules api={api} project={project.id} known={schedules} />}
            <Memory api={api} project={project} />
          </div>
          {api.projectPrompt && <Told read={api.projectPrompt} project={project.id} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}
