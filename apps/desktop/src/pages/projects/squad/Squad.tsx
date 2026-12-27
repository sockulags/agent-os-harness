import { message as failureText } from "@/lib/utils";
import type { ThreadItem } from "@/contracts/ThreadItem";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { Api } from "@/api";
import type { SquadSelection } from "@/contracts/SquadSelection";
import type { SquadState } from "@/contracts/SquadState";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { ReplyButton, useSwipe } from "../ProjectFeedback";
import { Animal, countRoles } from "./RolePicker";

export interface Source {
  api: Pick<Api, "getSquad" | "suggestSquad" | "editSquad" | "onProjectsChanged">;
  id: string;
  name: string;
  rows: ThreadRow[];
  open(id: string): void;
}

type Context = {
  source: Source;
  state?: SquadState;
  error: string;
  reload(): void;
  items: ThreadItem[];
  message: string;
  eligible: boolean;
  manual?: SquadSelection;
  auto?: SquadSelection;
  select(selection?: SquadSelection): void;
};
export const SquadContext = createContext<Context | null>(null);
type Picked = { id: string; selection: SquadSelection };

export function useSquad(source: Source | undefined, items: ThreadItem[], draft: string, enabled: boolean) {
  const id = source?.id;
  const api = source?.api;
  const [loaded, set] = useState<{ id: string; state: SquadState }>();
  const [error, fail] = useState("");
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
  const context: Context | null = source?.api.getSquad ? {
    source, items, state, error, reload, eligible, manual, auto, message,
    select: selection => pick(selection ? { id: source.id, selection } : undefined),
  } : null;
  const notice = eligible && manual ? <div className="flex items-center gap-2 px-3 text-xs text-muted-foreground">
    <span className="min-w-0 flex-1 truncate">{stale ? "Roles changed. Review in project settings." :
      (manual.roles.length ? countRoles(manual.roles.length) : "Project agent only") + (manual.saveDefault ? " · Saves project defaults" : " · Next task")}</span>
    <button className="min-h-8 shrink-0 text-teal-800 dark:text-teal-300" type="button" onClick={() => pick(undefined)}>Use automatic</button>
  </div> : null;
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
  return { context, notice, send, stale: eligible && stale, custom: eligible && !!manual };
}

export function Roster({ id }: { id: string }) {
  const context = useContext(SquadContext);
  const swipe = useSwipe();
  const assignment = context?.state?.assignments.find(a => a.id === id);
  if (!assignment || !context) return null;
  const members = assignment.members.filter(m => !m.removed);
  if (!members.length) return null;
  const { rows, open } = context.source;
  return <section className="max-w-3xl font-heading" aria-label="Task roles">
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
