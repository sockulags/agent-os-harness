import { message as failureText } from "@/lib/utils";
import { IconChevronDown } from "@tabler/icons-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { Api } from "@/api";
import type { SquadAssignment } from "@/contracts/SquadAssignment";
import type { SquadSelection } from "@/contracts/SquadSelection";
import type { SquadState } from "@/contracts/SquadState";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { ReplyButton, useSwipe } from "../ProjectFeedback";
import { Animal, countRoles, RolePicker } from "./RolePicker";

export interface Source {
  api: Pick<Api, "getSquad" | "suggestSquad" | "editSquad" | "onProjectsChanged">;
  id: string;
  name: string;
  rows: ThreadRow[];
  open(id: string): void;
}

type Context = { source: Source; state: SquadState; edit(a: SquadAssignment, title: string): void };
export const SquadContext = createContext<Context | null>(null);
const active = (a: SquadAssignment) => a.members.filter(m => !m.removed);
type Picked = { id: string; selection: SquadSelection };
type Popup = { state: SquadState; title: string; assignment?: SquadAssignment; selection: SquadSelection; suggested?: SquadSelection };

export function useSquad(source: Source | undefined, draft: string, enabled: boolean) {
  const id = source?.id;
  const api = source?.api;
  const [loaded, set] = useState<{ id: string; state: SquadState }>();
  const [error, fail] = useState("");
  const [popup, show] = useState<Popup>();
  const [picked, pick] = useState<Picked>();
  const [preview, suggest] = useState<Picked & { message: string }>();
  const sequence = useRef(0);
  const state = loaded?.id === id ? loaded?.state : undefined;
  const revision = state?.revision;
  const message = draft.trim();
  const manual = picked?.id === id ? picked?.selection : undefined;
  const eligible = enabled && !message.startsWith("/");
  const reload = useCallback(() => {
    if (!api?.getSquad || !id) return;
    const token = ++sequence.current;
    api.getSquad(id).then(state => {
      if (sequence.current === token) { set({ id, state }); fail(""); }
    }, e => { if (sequence.current === token) fail(failureText(e)); });
  }, [api, id]);
  const invalidate = useCallback(() => { sequence.current++; }, []);
  useEffect(() => {
    if (!api?.getSquad) return;
    reload();
    const off = api.onProjectsChanged?.(reload);
    return () => { invalidate(); off?.(); };
  }, [api, reload, invalidate]);
  useEffect(() => {
    if (!id || !api?.suggestSquad || !eligible || !message) return;
    let live = true;
    const timer = setTimeout(() => {
      api.suggestSquad!(id, message).then(selection => {
        if (live) suggest({ id, message, selection });
      }, () => { if (live) suggest(undefined); });
    }, 140);
    return () => { live = false; clearTimeout(timer); };
  }, [api, id, eligible, message, revision]);
  const auto = preview && preview.id === id && preview.message === message && preview.selection.revision === revision ? preview.selection : undefined;
  const selection = manual ?? auto;
  const stale = manual && manual.revision !== revision;
  const context = source && state ? {
    source, state,
    edit(assignment: SquadAssignment, title: string) {
      show({ assignment, state, title, selection: { roles: active(assignment).map(m => m.role), revision: state.revision, saveDefault: false } });
    },
  } : null;
  const header = source && api?.getSquad && <>
    {eligible && <button type="button" disabled={!state && !error} className="flex min-h-10 shrink-0 items-center gap-1 px-1 font-heading text-sm font-medium text-teal-800 dark:text-teal-300"
      title={error || "Choose roles for a new task"}
      onClick={() => {
        if (!state || error) return reload();
        show({ state, title: source.name + (message ? " / " + message : ""), suggested: auto ?? { roles: [], revision: state.revision, saveDefault: false },
          selection: { ...selection, revision: state.revision, roles: selection?.roles ?? [], saveDefault: stale ? false : !!selection?.saveDefault } });
      }}>
      {error ? "Retry roles" : stale ? "Review roles" : selection?.roles.length ? countRoles(selection.roles.length) : manual ? "Agent only" : "Roles"}
      <IconChevronDown className="size-4" />
    </button>}
    {popup && <RolePicker title={popup.title} defaults={popup.state.defaults} members={popup.assignment?.members}
      initial={popup.selection} suggested={popup.suggested?.roles} close={() => show(undefined)}
      apply={async (selection, confirm) => {
        if (popup.assignment) {
          if (!api.editSquad) throw Error("Editing is unavailable.");
          try { await api.editSquad(source.id, popup.assignment.id, selection, confirm); }
          finally { reload(); }
        } else pick({ id: source.id, selection });
      }} />}
  </>;
  // A fast send may beat the debounced preview. Resolve that exact message once.
  function send(submit: (choice?: SquadSelection) => void | Promise<boolean>) {
    if (!api?.suggestSquad || !id || !eligible || (!message && !manual)) return submit();
    if (stale) return Promise.resolve(false);
    const deliver = async (choice?: SquadSelection) => {
      if (manual) pick(current => current === picked ? undefined : current);
      const ok = await submit(manual || choice?.roles.length ? choice : undefined);
      if (ok === false && manual) pick(current => current ?? picked);
      if (manual || choice?.roles.length) reload();
      return ok;
    };
    return selection ? deliver(selection) : api.suggestSquad(id, message).then(deliver, () => deliver());
  }
  return { context, header, send, stale: eligible && stale, custom: eligible && !!manual };
}

export function Roster({ id, text }: { id: string; text: string }) {
  const context = useContext(SquadContext);
  const swipe = useSwipe();
  const assignment = context?.state.assignments.find(a => a.id === id);
  if (!assignment || !context) return null;
  const members = active(assignment);
  const { rows, open } = context.source;
  return <section className="max-w-3xl font-heading" aria-label="Task roles">
    <button type="button" className="flex min-h-10 items-center gap-1 text-sm font-semibold text-teal-800 dark:text-teal-300"
      onClick={() => context.edit(assignment, text)}>{members.length ? countRoles(members.length) : "Project agent only"}<IconChevronDown className="size-4" /></button>
    {members.map(({ role, thread }) => {
      const row = rows.find(row => row.meta.id === thread);
      const label = role.task + " · " + role.name;
      return <div key={role.id} className="flex items-center gap-2" {...(row ? swipe(label, "", row.meta.id) : {})}>
        <button type="button" disabled={!row} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl py-2 text-left enabled:hover:bg-foreground/5" onClick={() => row && open(row.meta.id)}>
          <Animal role={role} />
          <span className="min-w-0">
            <span className="block truncate font-semibold" title={label}>{label}</span>
            <span className="block truncate text-sm text-muted-foreground first-letter:uppercase">{row ? [row.status, row.now].filter(Boolean).join(" · ") : thread ? "Thread unavailable" : "Awaiting dispatch"}</span>
          </span>
        </button>
        {row && <ReplyButton id={row.meta.id} text={label} at="" />}
      </div>;
    })}
  </section>;
}
