import { IconFolderPlus, IconGitBranch, IconListDetails, IconPencil, IconPlus, IconX } from "@tabler/icons-react";
import { type FormEvent, useState } from "react";

import type { Api } from "@/api";
import { ErrorText } from "@/components/page";
import { Section, SECTIONS } from "@/components/sidebar";
import type { ThreadActions } from "@/components/thread-row";
import { moment } from "../scheduleWords";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { Project } from "@/contracts/Project";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { iconButton, Part, Remove, useChange } from "./parts";
import { type FilesApi, ProjectFiles, useProjectFiles } from "./ProjectFiles";
import { ProjectOverview } from "./ProjectOverview";
import { ProjectSchedules, type SchedulesApi, useProjectSchedules } from "./ProjectSchedules";

export type Source = Pick<Api, "projectPrompt" | "editProject" | "addProjectRepository" | "removeProjectRepository" | "editProjectMemory" | "chooseProject" | FilesApi | SchedulesApi>;

interface Props {
  api: Source;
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
      <button type="button" className={iconButton} aria-label="Edit project" title="Edit project" onClick={() => setDraft({ name: project.name, about: project.about })}><IconPencil /></button>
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

/** A folder on this computer, rather than a name on GitHub. */
const isPath = (text: string) => /^(~|[\\/]|[a-z]:)/i.test(text);

export function Repositories({ api, project, managed }: { api: Source; project: Project; managed?: boolean }) {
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
      {!project.repositories.length && !adding && <p className="px-2.5 text-xs text-muted-foreground">None yet. Add one, or name it in the chat and the agent adds it.</p>}
      <ul className="flex flex-col">
        {project.repositories.map((repository) => (
          <li key={repository.path} className="group/repository flex items-center gap-2 rounded-lg px-2.5 py-1 hover:bg-foreground/[0.035]">
            <IconGitBranch className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1" title={repository.path}>
              <span className="block truncate text-sm">{repository.name}</span>
              <span className="block truncate text-xs text-muted-foreground">{[repository.github ?? repository.path, repository.byAgent && "added by the agent"].filter(Boolean).join(" · ")}</span>
            </span>
            {managed ? <Remove name={repository.name} busy={busy} onRemove={() => void run(api.removeProjectRepository?.(project.id, repository.path))} />
              : <button type="button" disabled={busy} aria-label={`Remove ${repository.name} from the project`} title="Remove from the project. The folder and its threads stay."
              className={`${iconButton} opacity-0 group-focus-within/repository:opacity-100 group-hover/repository:opacity-100 pointer-coarse:opacity-100`}
              onClick={() => void run(api.removeProjectRepository?.(project.id, repository.path))}><IconX /></button>}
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

/** With `managed`, each line says who saved it and has its own way out. */
export function Memory({ api, project, managed }: { api: Source; project: Project; managed?: boolean }) {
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
      {!project.memory.length && !draft && <p className="px-2.5 text-xs text-muted-foreground">What every thread in the project should know, such as rules and decisions. The agents save here by themselves.</p>}
      <ul className="flex flex-col">
        {project.memory.map((line) => (
          <li key={line} className={cn("flex items-start gap-1", managed && "pr-2.5")}>
            {draft?.before === line ? <div className="min-w-0 flex-1">{form}</div> : <>
              <button type="button" title="Change" onClick={() => setDraft({ before: line, text: line })}
                className={cn("min-w-0 flex-1 rounded-lg px-2.5 py-1 text-left leading-relaxed wrap-anywhere hover:bg-foreground/[0.035]", managed ? "text-sm" : "text-xs")}>
                {line}
                {managed && <span className="block text-xs text-muted-foreground">{project.savedByAgent[line] ? `Saved by an agent ${moment(project.savedByAgent[line])}` : "Yours"}</span>}
              </button>
              {managed && <Remove name={line} busy={busy} onRemove={() => void run(api.editProjectMemory?.(project.id, line, null))} />}
            </>}
          </li>
        ))}
      </ul>
      {draft?.before === null && form}
      {!draft && error && <ErrorText className="px-2.5 text-xs">{error}</ErrorText>}
    </Part>
  );
}

/** What stands beside a project's chat. */
export function ProjectPanel({ api, project, rows, actions }: Props) {
  // Shown together, so none of them pushes another down when it comes.
  const files = useProjectFiles(api, project, rows);
  const schedules = useProjectSchedules(api, project.id);
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-4 py-4">
      <About api={api} project={project} />
      <Button size="xs" variant="outline" className="mx-2.5 w-fit" onClick={() => setOpen(true)}><IconListDetails data-icon="inline-start" />Overview</Button>
      <ProjectOverview open={open} onOpenChange={setOpen} api={api} project={project} rows={rows} files={files} schedules={schedules} onOpen={actions.open} />
      <div>
        {rows.length === 0 && <Part title="Threads"><p className="px-2.5 text-xs text-muted-foreground">Ask for something in the chat. The agent starts a thread for each piece of work.</p></Part>}
        {SECTIONS.map(({ label, statuses }) => (
          <Section key={label} label={label} rows={rows.filter((row) => statuses.includes(row.status))} current={null} actions={actions} />
        ))}
      </div>
      {files.files && schedules.rows && <>
        {api.projectFiles && <ProjectFiles api={api} project={project.id} known={files} rows={rows} onOpen={actions.open} />}
        <Repositories api={api} project={project} />
        {api.automations && <ProjectSchedules api={api} project={project.id} known={schedules} />}
        <Memory api={api} project={project} />
      </>}
    </div>
  );
}
