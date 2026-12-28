import { useContext, useState } from "react";
import { IconChevronRight } from "@tabler/icons-react";
import type { SquadSelection } from "@/contracts/SquadSelection";
import type { SquadAssignment } from "@/contracts/SquadAssignment";
import type { SquadState } from "@/contracts/SquadState";
import { Button } from "@/components/ui/button";
import { unpack } from "../feedback";
import { Part } from "../parts";
import { SquadContext } from "./Squad";
import { Animal, countRoles, RolePicker } from "./RolePicker";

interface Editor {
  state: SquadState;
  title: string;
  selection: SquadSelection;
  suggested?: SquadSelection;
  // null edits the project, undefined edits the next message.
  assignment?: SquadAssignment | null;
}

export function RoleSettings() {
  const context = useContext(SquadContext);
  const [editor, show] = useState<Editor>();
  if (!context) return null;
  const { source, state, error, reload, message, manual, auto, eligible, items, select } = context;
  if (!state || error) return <Part title="Roles">
    {error ? <div className="px-2.5 text-sm"><p role="alert">{error}</p><Button onClick={reload}>Retry</Button></div>
      : <p className="px-2.5 text-sm">Loading roles…</p>}
  </Part>;
  const { revision, defaults } = state;
  const titles = new Map<string, string>();
  for (const item of items) {
    if (item.type !== "user") continue;
    const { assignment, text } = unpack(item.text);
    if (assignment && text) titles.set(assignment, text);
  }
  const choice = manual ?? auto;
  const row = "flex w-full min-h-11 items-center gap-2 rounded-lg px-2.5 text-left text-sm hover:bg-foreground/5";
  const link = "shrink-0 text-xs font-medium text-teal-800 dark:text-teal-300";
  return <Part title="Roles" action={<Button size="xs" variant="ghost" className={link} onClick={() =>
    show({ state, title: source.name, assignment: null, selection: { revision, roles: defaults, saveDefault: true } })}>Edit defaults</Button>}>
    <p className="px-2.5 text-xs leading-relaxed text-muted-foreground">Squad chooses from these roles for each task. Simple questions stay in the chat.</p>
    <ul className="my-2 grid grid-cols-2 gap-3 px-2.5">
      {defaults.map(role => <li key={role.id} className="flex min-w-0 items-center gap-2">
        <Animal role={role} />
        <div className="min-w-0"><p className="truncate text-sm font-medium" title={role.task}>{role.task}</p>
          <p className="truncate text-xs text-muted-foreground">{role.name}</p></div>
      </li>)}
      {!defaults.length && <li className="col-span-2 text-sm">Project agent only</li>}
    </ul>
    {eligible && <button type="button" className={row} onClick={() => show({
      state, title: message || "Next task", suggested: auto ?? { revision, roles: [], saveDefault: false },
      selection: { revision, roles: choice?.roles ?? [], saveDefault: manual?.revision === revision && manual.saveDefault },
    })}>
      <span className="flex-1">Next task</span>
      <span className={link}>{manual ? manual.revision !== revision ? "Review roles" : manual.roles.length ? countRoles(manual.roles.length) : "Agent only" : "Automatic"}</span>
      <IconChevronRight className="size-4 text-muted-foreground" />
    </button>}
    {!!state.assignments.length && <details>
      <summary className="cursor-pointer px-2.5 py-2 text-sm">Assigned tasks</summary>
      {[...state.assignments].reverse().map((assignment, i) => {
        const roles = assignment.members.filter(m => !m.removed).map(m => m.role);
        const title = titles.get(assignment.id) ?? "Task " + (state.assignments.length - i);
        return <button type="button" key={assignment.id} className={row} onClick={() => show({
          state, title, assignment, selection: { revision, roles, saveDefault: false },
        })}>
          <span className="min-w-0 flex-1"><span className="block truncate">{title}</span>
            <span className="block truncate text-xs text-muted-foreground">{roles.map(role => role.name).join(", ") || "Project agent only"}</span>
          </span>
          <IconChevronRight className="size-4 text-muted-foreground" />
        </button>;
      })}
    </details>}
    {editor && <RolePicker title={editor.title} defaults={editor.state.defaults} members={editor.assignment?.members}
      projectDefaults={editor.assignment === null} initial={editor.selection} suggested={editor.suggested?.roles} close={() => show(undefined)}
      apply={async (selection, confirm) => {
        if (editor.assignment !== null && !confirm) return select(selection);
        if (!source.api.editSquad) throw Error("Editing is unavailable.");
        const change = editor.assignment ? { ...selection, saveDefault: false } : selection;
        try { await source.api.editSquad(source.id, editor.assignment?.id ?? null, change, confirm); }
        finally { reload(); }
      }} />}
  </Part>;
}
