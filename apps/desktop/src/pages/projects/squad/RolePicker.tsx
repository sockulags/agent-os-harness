import { IconCheck, IconChevronRight, IconPlus } from "@tabler/icons-react";
import { useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { SquadRole } from "@/contracts/SquadRole";
import type { SquadSelection } from "@/contracts/SquadSelection";
import type { SquadMember } from "@/contracts/SquadMember";
import { WINDOW } from "@/lib/glass";
import { cn, message } from "@/lib/utils";
import rabbit from "./Rabbit.svg";
import owl from "./Owl.svg";
import turtle from "./Turtle.svg";
import octopus from "./Octopus.svg";

const animals: Record<string, string> = { rabbit, owl, turtle, octopus };
const accent = "text-teal-800 dark:text-teal-300";
const action = "min-h-12 w-full rounded-2xl bg-teal-700 font-semibold text-white dark:bg-[#4bd3c3] dark:text-teal-950 disabled:opacity-50";
export const countRoles = (n: number) => n === 1 ? "1 role" : n + " roles";

export function Animal({ role }: { role: SquadRole }) {
  return <img className="size-9 shrink-0" alt={role.animal} src={animals[role.animal]} />;
}

interface Props {
  title: string;
  projectDefaults?: boolean;
  defaults: SquadRole[];
  initial: SquadSelection;
  members?: SquadMember[];
  suggested?: SquadRole[];
  close(): void;
  apply(selection: SquadSelection, confirmed: boolean): Promise<void>;
}

function unique(roles: SquadRole[]) {
  return Array.from(new Map(roles.map(role => [role.id, role])).values());
}

export function RolePicker({ projectDefaults, title, defaults, initial, members, suggested, close, apply }: Props) {
  const [roles, setRoles] = useState(() => unique([...defaults, ...(members?.map(m => m.role) ?? []), ...initial.roles]));
  const [chosen, choose] = useState(initial.roles.map(role => role.id));
  const [saveDefault, save] = useState(initial.saveDefault);
  const [edit, setEdit] = useState<SquadRole>();
  const [confirm, ask] = useState(false);
  const [busy, pending] = useState(false);
  const [error, fail] = useState("");
  const selected = roles.filter(role => chosen.includes(role.id));
  const original = roles.find(role => role.id === edit?.id);
  const removed = members?.filter(m => m.thread && !m.removed && !chosen.includes(m.role.id)) ?? [];
  const [manual, setManual] = useState(!suggested || !suggested.length || chosen.length !== suggested.length || suggested.some(role => !chosen.includes(role.id)));
  const valid = edit && edit.name.trim() && edit.task.trim();
  const toggle = (id: string) => {
    setManual(true);
    choose(chosen.includes(id) ? chosen.filter(other => other !== id) : [...chosen, id]);
  };
  const submit = async () => {
    if (edit) {
      if (!valid) return;
      const role = { ...edit, name: edit.name.trim(), task: edit.task.trim() };
      setManual(true);
      setRoles(unique([...roles, role]));
      if (!chosen.includes(role.id)) toggle(role.id);
      setEdit(undefined);
      return;
    }
    pending(true);
    fail("");
    try {
      await apply({ revision: initial.revision, roles: selected, saveDefault }, confirm);
      close();
    } catch (e) {
      const reason = message(e);
      if (reason.includes("SQUAD_CONFIRM")) ask(true);
      else fail(reason.includes("SQUAD_STALE") ? "Roles changed. Close and reopen to review them." :
        reason.includes("SQUAD_BUSY") ? "A thread is starting. Try again shortly." : reason);
    } finally {
      pending(false);
    }
  };
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent className={cn(WINDOW, "bg-stone-50! dark:bg-[#131817]! flex max-h-[min(94dvh,94%)] w-full max-w-md flex-col overflow-y-auto rounded-3xl p-5 font-heading max-sm:top-auto max-sm:bottom-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:pb-[max(1.25rem,env(safe-area-inset-bottom))]")}>
      <div className="mx-auto mb-4 h-1 w-12 shrink-0 rounded-full bg-muted-foreground/60 sm:hidden" />
      <div className="flex items-center justify-between gap-2">
        <DialogTitle className="text-2xl">{confirm ? "Remove from this task?" : edit ? original ? "Edit role" : "Add role" : projectDefaults ? "Project roles" : members ? "Roles for next task" : "Roles for this task"}</DialogTitle>
        <button className={cn(accent, "min-h-10")} disabled={busy} onClick={() => edit ? setEdit(undefined) : close()}>{edit || confirm ? "Cancel" : "Close"}</button>
      </div>
      <p className="mt-1 mb-5 line-clamp-2 shrink-0 text-sm wrap-anywhere text-muted-foreground">{original ? original.name + " / " + original.task : title}</p>
      <form className="grid min-w-0 grid-cols-1 gap-5" onSubmit={e => { e.preventDefault(); void submit(); }}>
        {confirm ? <p className="wrap-anywhere">Only the original task will change. {removed.map(m => m.role.name).join(", ") || "Current threads"} will continue separately. Their work and previous replies will stay in the project.</p> :
          edit ? <>
            <label className="font-semibold">Name<Input className="mt-2 h-12 font-normal" maxLength={40} required value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
            <fieldset className="grid grid-cols-4 gap-3">
              <legend className="mb-3 font-semibold">Animal</legend>
              {Object.entries(animals).map(([animal, src]) => <button type="button" key={animal} aria-pressed={edit.animal === animal}
                className="relative grid h-18 place-items-center rounded-2xl border bg-foreground/5 aria-pressed:border-teal-500 aria-pressed:bg-teal-500/15"
                onClick={() => setEdit({ ...edit, animal })}>
                <img src={src} alt={animal} className="size-12" />
                {edit.animal === animal && <IconCheck className="absolute -top-1 -right-1 size-5 rounded-full bg-teal-300 p-0.5 text-teal-950" />}
              </button>)}
            </fieldset>
            <label className="font-semibold">Task<Input className="mt-2 h-12 font-normal" maxLength={160} required value={edit.task} onChange={e => setEdit({ ...edit, task: e.target.value })} /></label>
            <p className="text-sm text-muted-foreground">Project permissions stay the same.</p>
          </> : <>
            {suggested && <div className="grid grid-cols-2 rounded-xl bg-foreground/5 p-1">
              {["Suggested", "Choose roles"].map((label, i) => <button key={label} type="button" aria-pressed={manual === Boolean(i)}
                onClick={() => {
                  setManual(i === 1);
                  if (!i) {
                    choose(suggested.map(r => r.id));
                    setRoles(unique([...roles, ...suggested]));
                  }
                }}
                className="min-h-10 rounded-lg font-medium text-muted-foreground aria-pressed:bg-teal-600/20 aria-pressed:text-foreground">{label}</button>)}
            </div>}
            <div>
              <p className={cn(accent, "text-sm font-semibold")}>{projectDefaults ? "Select the roles Squad can suggest" : members ? "Use roles from this task" : manual ? "Choose up to 8 roles" : selected.length ? "Suggested for this task" : "The project agent can handle this alone"}</p>
              {roles.map(role => <div key={role.id} className="flex min-h-17 items-center border-b border-foreground/15">
                <button type="button" className="flex min-w-0 flex-1 items-center gap-3 py-2 text-left" disabled={busy || (chosen.length >= 8 && !chosen.includes(role.id))} onClick={() => setEdit(role)}>
                  <Animal role={role} />
                  <span className="min-w-0 flex-1 wrap-anywhere"><strong className="block font-semibold">{role.task}</strong><span className="text-sm text-muted-foreground">{role.name}</span></span>
                  <IconChevronRight className="size-5 shrink-0 text-muted-foreground" />
                </button>
                <button type="button" role="checkbox" aria-label={role.name} aria-checked={chosen.includes(role.id)} disabled={busy || (chosen.length >= 8 && !chosen.includes(role.id))}
                  className="grid size-11 shrink-0 place-items-center disabled:opacity-50" onClick={() => toggle(role.id)}>
                  {chosen.includes(role.id) ? <IconCheck className="size-6 rounded-full bg-[#4bd3c3] p-0.5 text-teal-950" /> : <span className="size-5 rounded-full border border-muted-foreground" />}
                </button>
              </div>)}
              <button type="button" disabled={busy || chosen.length >= 8} className={cn(accent, "mt-2 flex min-h-11 items-center gap-1 font-semibold disabled:opacity-50")}
                onClick={() => setEdit({ id: crypto.randomUUID(), animal: "rabbit", name: "", task: "" })}><IconPlus className="size-4" />Add role</button>
            </div>
            {members && <p className="text-sm text-muted-foreground">These choices apply to your next task. Sent tasks keep their roles.</p>}
            {projectDefaults ? <p className="text-sm text-muted-foreground">Changes apply to new tasks. Unchecked roles will be removed from project defaults.</p> : <label className="flex min-h-10 items-center gap-3 text-sm"><input className="size-5 accent-teal-600" type="checkbox" disabled={busy} checked={saveDefault} onChange={e => save(e.target.checked)} />Save selected roles as project defaults when sent</label>}
          </>}
        {error && <p role="alert" className="text-sm wrap-anywhere text-destructive">{error}</p>}
        {!edit && !confirm && removed.length > 0 && <button type="button" className={accent} disabled={busy} onClick={() => ask(true)}>Detach from original task…</button>}
        <button className={action} disabled={busy || (!!edit && !valid)}>{confirm ? "Let work continue separately" : edit ? projectDefaults || members ? "Apply changes" : "Apply to this task" : projectDefaults ? "Save project defaults" : selected.length ? "Use " + countRoles(selected.length) : "Use project agent only"}</button>
      </form>
    </DialogContent>
  </Dialog>;
}
