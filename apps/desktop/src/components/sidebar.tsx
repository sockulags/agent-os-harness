import { IconChevronRight, IconFiles, IconKeyboard, IconPlus, IconSearch, IconSettings } from "@tabler/icons-react";
import { useAddons } from "@/addons/useAddons";
import { type ReactNode, useState } from "react";

import type { ThreadHit } from "@/contracts/ThreadHit";
import type { ThreadRow } from "@/contracts/ThreadRow";
import type { ThreadStatus } from "@/contracts/ThreadStatus";
import { cn } from "@/lib/utils";
import { isLater } from "@/lib/later";
import { questionCount } from "@/lib/needs";
import { read } from "../pages/localDraft";
import { Row, type ThreadActions, unread } from "./thread-row";
import { useThreadSearch } from "./useThreadSearch";
import logo from "@/assets/agent-os.svg";

export type SidebarPage = "new" | null;

interface Props {
  git?: ReactNode;
  /** The projects over the thread list, or false until the threads are known: the whole list comes at once. */
  projects?: ReactNode;
  /** Projects by id, with their names, or null until they are known. Their threads show there; the thread list has only those that need the user. */
  grouped?: ReadonlyMap<string, string> | null;
  rows: ThreadRow[];
  /** The open thread, raised as a glass card. */
  current: string | null;
  page: SidebarPage;
  version: string | null;
  onNew(): void;
  canCompare: boolean;
  onTool(tool: "inbox" | "conflicts"): void;
  /** Whether the settings dialog is open. */
  settingsOpen: boolean;
  onSettings(): void;
  onShortcuts(): void;
  /** Shows or hides what an add-on has beside the threads. */
  onPanel?(addon: string): void;
  actions: ThreadActions;
  /** Looks for words in what was said in the threads. */
  search?(words: string): Promise<ThreadHit[]>;
  /** Spec 70: the version of a downloaded update, waiting for a restart. */
  update?: string | null;
  onRestart?(): void;
}

/** Questions put off come after the work that goes on. */
export const LATER = "For later";

export const SECTIONS: { label: string; statuses: ThreadStatus[] }[] = [
  { label: "Waiting for you", statuses: ["waiting"] },
  { label: "Failed", statuses: ["blocked", "stuck"] },
  { label: "In progress", statuses: ["running", "queued"] },
  { label: "Paused", statuses: ["paused"] },
  { label: "Recent", statuses: ["idle"] },
  { label: "Done", statuses: ["done"] },
];

export const inSection = (rows: ThreadRow[], statuses: ThreadStatus[]) => rows.filter((row) => statuses.includes(row.status) && !isLater(row))
  // What is pinned comes before the rest that is quiet.
  .sort((a, b) => Number(quiet(b) && b.meta.pinned) - Number(quiet(a) && a.meta.pinned));

const quiet = (row: ThreadRow) => ["idle", "done", "paused"].includes(row.status);

const FINISHED = "Finished since last time";

/** What finished while the user was elsewhere comes before what still goes on. */
function sections(rows: ThreadRow[], fresh: (row: ThreadRow) => boolean): { label: string; statuses: ThreadStatus[]; rows: ThreadRow[] }[] {
  const found = SECTIONS.map((section) => ({ ...section, rows: inSection(rows, section.statuses).filter((row) => !fresh(row)) }));
  const extra = (label: string, some: (row: ThreadRow) => boolean) => ({ label, statuses: [], rows: rows.filter(some) });
  found.splice(2, 0, extra(FINISHED, fresh));
  found.splice(4, 0, extra(LATER, isLater));
  return found;
}

/** The threads from top to bottom, for moving between them with the keyboard. */
export function sidebarOrder(rows: ThreadRow[]): ThreadRow[] {
  return sections(rows, (row) => unread(row)).flatMap(({ rows }) => rows.filter((row) => !row.older));
}

export function Section({ label, rows, current, actions, projects, quiet, mark }: { /** The search words, which stand out. */ mark?: string; quiet?: boolean; projects?: ReadonlyMap<string, string> | null; label: string; rows: ThreadRow[]; current: string | null; actions: ThreadActions }) {
  const [foldedAt, fold] = useState<{ current: string | null; mark?: string } | null>(null);
  const selected = rows.some(row => row.meta.id === current);
  const closed = foldedAt !== null && foldedAt.mark === mark && (!selected || foldedAt.current === current);
  if (foldedAt && !closed) fold(null);
  else if (foldedAt && foldedAt.current !== current) fold({ current, mark });
  const [showOlder, setShowOlder] = useState(false);
  const older = rows.filter(row => {
    if (!row.older || row.meta.pinned || row.meta.id === current) return false;
    const seen = read(`harness.thread.${row.meta.id}.result`);
    return !seen || seen === row.lastActivity;
  });
  const hidden = new Set(older);
  const recent = rows.filter(row => !hidden.has(row));
  if (rows.length === 0) return null;
  return (
    <section className="pb-2" aria-label={quiet ? `Project: ${label}` : label}>
      {/* Each section's name sticks to the top while its threads pass under it. */}
      <h2 className="sticky pointer-coarse:static top-0 z-10 -mx-1 flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium text-muted-foreground backdrop-blur-xl">
        <button type="button" aria-expanded={!closed} className="flex min-h-6 w-full items-center gap-1.5 rounded-md text-left text-sm hover:text-foreground pointer-coarse:min-h-10"
          onClick={() => fold(closed ? null : { current, mark })}>
          <IconChevronRight aria-hidden className={cn("size-3.5", !closed && "rotate-90")} />
          <span>{label}</span>
          <span className="ml-auto tabular-nums">{rows.length}</span>
        </button>
      </h2>
      <ul hidden={closed} className={closed ? "hidden" : "flex flex-col gap-px"}>
        {(showOlder ? rows : recent).map((row) => (
          <Row key={row.meta.id} row={row} quiet={quiet} mark={mark} home={row.meta.member && projects?.get(row.meta.member.project)} current={row.meta.id === current} actions={actions} />
        ))}
      </ul>
      {!closed && older.length > 0 && (
        <button
          type="button"
          className="flex items-center gap-1 rounded-md px-2.5 pt-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground pointer-coarse:min-h-10 pointer-coarse:w-full pointer-coarse:pt-0"
          aria-expanded={showOlder}
          onClick={() => setShowOlder(!showOlder)}
        >
          <IconChevronRight className={cn("size-3 transition-transform", showOlder && "rotate-90")} />
          {showOlder ? "Hide earlier" : `Earlier · ${older.length}`}
        </button>
      )}
    </section>
  );
}

function FootButton({ label, title, current, onClick, children, className }: { label: string; title?: string; current: boolean; onClick(): void; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title ?? label}
      aria-current={current}
      onClick={onClick}
      className={cn(
        "flex h-8 pointer-coarse:h-10 pointer-coarse:min-w-10 pointer-coarse:justify-center items-center gap-1.5 rounded-lg px-2 text-sm text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground aria-[current=true]:bg-foreground/[0.07] aria-[current=true]:text-foreground [&_svg]:size-4",
        className,
      )}
    >
      {children}
    </button>
  );
}

const NO_PROJECTS: ReadonlyMap<string, string> = new Map();

/** Spec 61: threads by where they stand, and the settings dialog at the foot. */
export function Sidebar({ git, projects, grouped = NO_PROJECTS, rows, current, page, version, onNew, canCompare, onTool, settingsOpen, onSettings, onShortcuts, onPanel, actions, search, update = null, onRestart }: Props) {
  const questions = questionCount(rows.filter((row) => row.decisions?.length));
  const { on } = useAddons();
  const [query, setQuery] = useState("");
  // One opened from there keeps its place while it is read.
  const [kept, keep] = useState<string | null>(null);
  const fresh = (row: ThreadRow) => row.status === "idle" && (row.meta.id === current ? row.meta.id === kept : unread(row));
  const term = query.trim().toLowerCase();
  const matches = term ? rows.filter(({ meta, origin, activeWorkers }) =>
    [meta.title, origin, meta.project ?? "No folder", meta.provider, meta.model, meta.confirmedModelName,
      ...(activeWorkers ?? []).flatMap(worker => [worker.id, worker.title, worker.provider, worker.model])]
      .some(value => value?.toLowerCase().includes(term)),
  ).map(row => row.older ? { ...row, older: false } : row) : rows.filter(({ meta }) => !meta.member || !grouped?.has(meta.member.project));
  const content = useThreadSearch(term, search);
  const matched = new Set(matches.map(row => row.meta.id));
  const said = content.hits.flatMap(({ id, excerpt }) => {
    const row = matched.has(id) ? undefined : rows.find(known => known.meta.id === id);
    return row ? [{ row, excerpt }] : [];
  });
  return (
    <nav className="flex min-h-0 flex-1 flex-col p-2 text-foreground" aria-label="Threads">
      <div className="-mt-2 flex h-12 shrink-0 items-center pr-2.5 pl-2" data-tauri-drag-region>
        {/* The logo is the sidebar's first row, so the window needs no title strip. */}
        <span className="flex items-center gap-1 text-sm" data-tauri-drag-region title={version ? `Squad v${version}` : "Squad"}>
          <img src={logo} alt="" className="pointer-events-none size-4.5" />
          <span className="pointer-events-none font-heading font-semibold">Squad</span>
        </span>
        <button
          type="button"
          aria-label="New thread"
          title="New thread (Ctrl+N)"
          aria-current={page === "new"}
          onClick={onNew}
          className="ml-auto flex h-7 pointer-coarse:h-10 pointer-coarse:px-3 items-center gap-1 rounded-lg bg-background/70 px-2 text-xs font-medium shadow-xs ring-1 ring-foreground/10 transition-colors hover:bg-background"
        >
          <IconPlus className="size-3.5" /> New
        </button>
      </div>
      <div className="mb-2 border-b border-foreground/8 pb-2">
        <div className="flex items-center gap-1">
        <label className="flex h-8 pointer-coarse:h-10 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2 text-muted-foreground hover:bg-foreground/5 focus-within:ring-1 focus-within:ring-ring/40">
          <IconSearch className="size-4 shrink-0" />
          <input id="thread-search" type="search" aria-keyshortcuts="Control+k" title="Search titles, folders and messages (Ctrl+K)" aria-label="Search threads" placeholder="Search" value={query} onChange={event => setQuery(event.target.value)}
            onKeyDown={event => { if (event.key === "Escape") setQuery(""); }}
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground" />
          {!query && <kbd aria-hidden className="rounded border px-1 font-sans text-xs pointer-coarse:hidden">Ctrl+K</kbd>}
        </label>
        <button type="button" className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/5 pointer-coarse:size-10"
          onClick={onShortcuts} aria-keyshortcuts="Control+/" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (Ctrl+/)">
          <IconKeyboard className="size-4.5" />
        </button>
        {canCompare && rows.some(row => row.activeWorkers?.length) && (
          <button type="button" onClick={() => onTool("conflicts")} aria-label="Compare active files" title="Compare active files"
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-foreground/5 hover:text-foreground"><IconFiles className="size-4" /></button>
        )}
        </div>
        {!term && git}
      </div>
      {projects !== false && <div className="fade-edges -mx-2 min-h-0 flex-1 overflow-y-auto px-2 pb-6">
        {/* Over the projects too, since it goes through their questions as well. */}
        {!term && questions > 0 && (
          <button type="button" onClick={() => onTool("inbox")} title="One question at a time, from every thread and project"
            className="mb-1 flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm font-medium transition-colors hover:bg-foreground/5 pointer-coarse:h-10">
            <span className="min-w-0 flex-1 truncate">{questions === 1 ? "Answer 1 question" : `Go through ${questions} questions`}</span>
            <span className="mr-1 size-2 shrink-0 rounded-full bg-amber-500" aria-hidden />
          </button>
        )}
        {!term && projects}
        {(term ? sections(matches, () => false) : sections(matches, fresh)).map((section) => (
          <Section
            key={section.label}
            label={section.label}
            projects={grouped}
            rows={section.rows}
            mark={term || undefined}
            current={current}
            actions={section.label === FINISHED ? { ...actions, open: (id) => { keep(id); actions.open(id); } } : actions}
          />
        ))}
        {said.length > 0 && (
          <section className="pb-3" aria-label="Found in messages">
            <h2 className="px-2.5 py-1.5 text-xs font-medium text-muted-foreground">Found in messages</h2>
            <ul className="flex flex-col gap-px">
              {said.map(({ row, excerpt }) => <Row key={row.meta.id} row={row} excerpt={excerpt} mark={term} current={row.meta.id === current} actions={actions} />)}
            </ul>
          </section>
        )}
        {content.failed && <p className="px-2.5 py-2 text-xs text-muted-foreground">Could not search the messages.</p>}
        {term && !matches.length && !said.length && (
          <p className="px-2.5 py-2 text-xs text-muted-foreground" role="status">{content.searching ? "Searching messages…" : "No matching threads"}{!content.searching && <button type="button" className="ml-2 text-foreground underline underline-offset-2 pointer-coarse:min-h-10" onClick={() => setQuery("")}>Clear the search</button>}</p>
        )}
      </div>}
      <div className="mt-auto flex items-center gap-1 border-t border-black/5 pt-1.5 dark:border-white/5">
        {/* Spec 64: Providers, Resources and Settings live in one dialog. */}
        <FootButton label="Open settings" title="Settings (Ctrl+,)" current={settingsOpen} onClick={onSettings}>
          <IconSettings /> Settings
        </FootButton>
        {onPanel && on.map(({ id, name, Icon, panel }) => panel && (
          <FootButton key={id} label={name} title={`${name} (${panel.keys[0]?.[0]})`} current={false} onClick={() => onPanel(id)}>
            <Icon /> {!update && name}
          </FootButton>
        ))}
        {update && (
          <button
            type="button"
            onClick={onRestart}
            title={`Version ${update} is downloaded. Restart to use it; it also installs when you close the app.`}
            className="ml-auto flex h-7 pointer-coarse:h-10 items-center gap-1.5 rounded-lg px-2 text-xs text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground"
          >
            <span className="size-1.5 rounded-full bg-primary" aria-hidden />
            Restart for {update}
          </button>
        )}
      </div>
    </nav>
  );
}
