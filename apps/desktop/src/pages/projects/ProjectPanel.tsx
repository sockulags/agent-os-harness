import { IconChevronRight, IconFolderPlus, IconGitBranch, IconPencil, IconPlus } from "@tabler/icons-react";
import { type ReactNode, type FormEvent, useState } from "react";

import type { Api } from "@/api";
import { touch } from "@/lib/touch";
import { ErrorText } from "@/components/page";
import { inSection, LATER, Section, SECTIONS } from "@/components/sidebar";
import { isLater } from "@/lib/later";
import type { ThreadActions } from "@/components/thread-row";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Project } from "@/contracts/Project";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { iconButton, isPath, Part, Remove, useChange } from "./parts";
import { type FilesApi, ProjectFiles, useProjectFiles } from "./ProjectFiles";
import { ProjectPulls } from "./ProjectPulls";
import { type OverviewPart, ProjectOverview } from "./ProjectOverview";
import { type SchedulesApi, useProjectSchedules } from "./ProjectSchedules";

export type Source = Pick<Api, "projectPrompt" | "editProject" | "addProjectRepository" | "removeProjectRepository" | "editProjectMemory" | "chooseProject" | FilesApi | SchedulesApi>;

interface Props {
  /** What the chat\'s own agent is doing. */
  work?: ReactNode;
  api: Api;
  project: Project;
  /** The project's threads, without its chat. */
  rows: ThreadRow[];
  actions: ThreadActions;
}

export function About({ api, project }: { api: Source; project: Project }) {
  const [draft, setDraft] = useState<{ name: string; about: string } | null>(null);
  const { busy, error, run } = useChange();
  if (!draft) return (
    <div className="flex items-start gap-2 px-2.5">
      <div className="min-w-0 flex-1">
        <h2 className="truncate font-heading text-sm font-semibold">{project.name}</h2>
        {project.about && <p className="text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere text-muted-foreground">{project.about}</p>}
      </div>
      <Button type="button" size="xs" variant="ghost" className="text-muted-foreground pointer-coarse:hidden pointer-coarse:[[data-edit]_&]:inline-flex" aria-label="Edit project" title="Edit name and description" onClick={() => setDraft({ name: project.name, about: project.about })}>{touch() ? <IconPencil /> : "Edit"}</Button>
    </div>
  );
  return (
    <form className="flex flex-col gap-2 px-2.5" onSubmit={(event) => {
      event.preventDefault();
      void run(api.editProject?.(project.id, draft.name, draft.about)).then((saved) => { if (saved) setDraft(null); });
    }}>
      <Input autoFocus aria-label="Project name" value={draft.name} maxLength={80} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
      <Textarea aria-label="What it is about" className="min-h-20 text-sm" value={draft.about} onChange={(event) => setDraft({ ...draft, about: event.target.value })} />
      {error && <ErrorText>{error}</ErrorText>}
      <div className="flex gap-2">
        <Button type="submit" size="xs" disabled={busy || !draft.name.trim()}>Save</Button>
        <Button type="button" size="xs" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
      </div>
    </form>
  );
}

export function Repositories({ api, project }: { api: Source; project: Project }) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const { busy, error, run } = useChange();
  const add = async (from: { path?: string; github?: string }) => {
    if (!await run(api.addProjectRepository?.(project.id, from))) return;
    setText("");
    setAdding(false);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const typed = text.trim();
    if (typed) void add(isPath(typed) ? { path: typed } : { github: typed });
  };
  return (
    <Part title="Repositories" action={<button type="button" className={iconButton} aria-label="Add a repository" title="Add a repository" aria-expanded={adding} onClick={() => setAdding(!adding)}><IconPlus /></button>}>
      {!project.repositories.length && !adding && <p className="px-2.5 text-xs text-muted-foreground">Name one in the chat and the agent adds it.</p>}
      <ul className="flex flex-col">
        {project.repositories.map((repository) => (
          <li key={repository.path} className="flex items-center gap-2 rounded-lg px-2.5 py-1 hover:bg-foreground/[0.035]">
            <IconGitBranch className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1" title={repository.path}>
              <span className="block truncate text-sm">{repository.github ?? repository.name}</span>
              {!repository.github && <span className="block truncate text-xs text-muted-foreground">{repository.path}</span>}
            </span>
            <Remove name={repository.name} busy={busy} onRemove={() => void run(api.removeProjectRepository?.(project.id, repository.path))} />
          </li>
        ))}
      </ul>
      {adding && (
        <form className="flex flex-col gap-2 px-2.5 pt-1" onSubmit={submit}>
          <Input autoFocus aria-label="Repository" placeholder="owner/name or a folder" value={text} disabled={busy} onChange={(event) => setText(event.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="xs" disabled={busy || !text.trim()}>{busy ? "Adding…" : "Add"}</Button>
            {api.chooseProject && (
              <Button type="button" size="xs" variant="outline" disabled={busy}
                onClick={() => void run(api.chooseProject?.().then(async (folder) => {
                  if (!folder) return;
                  await api.addProjectRepository?.(project.id, { path: folder.path });
                  setAdding(false);
                }))}>
                <IconFolderPlus data-icon="inline-start" />Choose folder
              </Button>
            )}
          </div>
        </form>
      )}
      {error && <ErrorText className="px-2.5 text-xs">{error}</ErrorText>}
    </Part>
  );
}

/** Rules, decisions and facts. Only what the agent saved by itself is marked. */
export function Memory({ api, project }: { api: Source; project: Project }) {
  /** The line being changed; `before` is null for a new one. */
  const [draft, setDraft] = useState<{ before: string | null; text: string } | null>(null);
  const { busy, error, run } = useChange();
  const save = (text: string | null) => {
    if (!draft) return;
    void run(api.editProjectMemory?.(project.id, draft.before, text)).then((saved) => { if (saved) setDraft(null); });
  };
  const form = draft && (
    <form className="flex flex-col gap-2 px-2.5 py-1" onSubmit={(event) => { event.preventDefault(); save(draft.text); }}>
      <Textarea autoFocus aria-label="Memory line" className="min-h-16 text-sm" maxLength={1000} value={draft.text} onChange={(event) => setDraft({ ...draft, text: event.target.value })} />
      {error && <ErrorText className="text-xs">{error}</ErrorText>}
      <div className="flex gap-2">
        <Button type="submit" size="xs" disabled={busy || !draft.text.trim()}>Save</Button>
        <Button type="button" size="xs" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
        {draft.before !== null && <Button type="button" size="xs" variant="ghost" className="ml-auto text-destructive" disabled={busy} onClick={() => save(null)}>Remove</Button>}
      </div>
    </form>
  );
  return (
    <Part title="Memory" action={<button type="button" className={iconButton} aria-label="Add to memory" title="Add to memory" onClick={() => setDraft({ before: null, text: "" })}><IconPlus /></button>}>
      {!project.memory.length && !draft && <p className="px-2.5 text-xs text-muted-foreground">What every thread should know. The agent saves rules and decisions here.</p>}
      <ul className="flex flex-col">
        {project.memory.map((line) => (
          <li key={line} className="flex items-start gap-1 pr-2.5">
            {draft?.before === line ? <div className="min-w-0 flex-1">{form}</div> : <>
              <button type="button" title="Change" onClick={() => setDraft({ before: line, text: line })}
                className="min-h-8 min-w-0 flex-1 rounded-lg px-2.5 py-1 pointer-coarse:min-h-10 text-left text-sm leading-relaxed wrap-anywhere hover:bg-foreground/[0.035]">
                {line}
                {project.savedByAgent[line] && <span className="block text-xs text-muted-foreground">Saved by the agent</span>}
              </button>
              <Remove name={line} busy={busy} onRemove={() => void run(api.editProjectMemory?.(project.id, line, null))} />
            </>}
          </li>
        ))}
      </ul>
      {draft?.before === null && form}
      {!draft && error && <ErrorText className="px-2.5 text-xs">{error}</ErrorText>}
    </Part>
  );
}

/** What stands beside a project's chat: its threads and what they made. The rest is one tap away. */
export function ProjectPanel({ api, project, rows, actions, work }: Props) {
  // Shown together, so none of them pushes another down when it comes.
  const files = useProjectFiles(api, project, rows);
  const schedules = useProjectSchedules(api, project.id);
  const [open, setOpen] = useState<OverviewPart | null>(null);
  const parts: [OverviewPart, number][] = [
    ["Repositories", project.repositories.length],
    ...(api.automations && schedules.rows ? [["Schedules", schedules.rows.length] as [OverviewPart, number]] : []),
    ["Memory", project.memory.length],
  ];
  return (
    <div className="flex flex-col gap-4 py-4">
      <ProjectOverview open={open !== null} start={open} onOpenChange={(next) => { if (!next) setOpen(null); }} api={api} project={project} rows={rows} files={files} schedules={schedules} onOpen={actions.open} />
      {api.getSquad && <button type="button" className="flex min-h-9 items-center justify-between rounded-lg px-2.5 text-sm hover:bg-foreground/5 pointer-coarse:min-h-11" onClick={() => setOpen("Roles")}>
        Project settings<IconChevronRight className="size-4 text-muted-foreground" />
      </button>}
      <div>
        {rows.length === 0 && <Part title="Threads"><p className="px-2.5 text-xs text-muted-foreground">The agent starts one for each piece of work.</p></Part>}
        {SECTIONS.map(({ label, statuses }) => (
          <Section key={label} quiet label={label} rows={inSection(rows, statuses)} current={null} actions={actions} />
        ))}
        <Section quiet label={LATER} rows={rows.filter(isLater)} current={null} actions={actions} />
      </div>
      {files.files && schedules.rows && <>
        {/* The state of the work comes before what it is made of. */}
        {project.repositories.length > 0 && api.projectPulls && <ProjectPulls api={api} project={project.id} rows={rows} onOpen={actions.open} />}
        {api.projectFiles && <ProjectFiles api={api} project={project.id} known={files} rows={rows} onOpen={actions.open} />}
        <ul aria-label="More about the project" className="flex flex-col border-t border-foreground/8 pt-3">
          {parts.map(([part, count]) => (
            <li key={part}>
              <button type="button" className="flex min-h-8 w-full items-center gap-1.5 rounded-lg px-2.5 text-left text-sm hover:bg-foreground/[0.035] pointer-coarse:min-h-10" onClick={() => setOpen(part)}>
                <span className="flex-1">{part}</span>
                {count > 0 && <span className="text-xs text-muted-foreground">{count}</span>}
                <IconChevronRight className="-mr-1 size-3.5 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
        {/* Its own changes come late, and last they push nothing down. */}
        {work}
      </>}
    </div>
  );
}
