import { IconChevronRight, IconFiles, IconInbox, IconKeyboard, IconMicrophone, IconPlus, IconSearch, IconSettings } from "@tabler/icons-react";
import { type ReactNode, useState } from "react";

import type { ThreadHit } from "@/contracts/ThreadHit";
import type { ThreadRow } from "@/contracts/ThreadRow";
import type { ThreadStatus } from "@/contracts/ThreadStatus";
import { touch } from "@/lib/touch";
import { cn } from "@/lib/utils";
import { read } from "../pages/localDraft";
import { Row, type ThreadActions } from "./thread-row";
import { useThreadSearch } from "./useThreadSearch";
import logo from "@/assets/agent-os.svg";

export type SidebarPage = "new" | null;

interface Props {
  git?: ReactNode;
  /** The projects over the thread list. */
  projects?: ReactNode;
  /** Projects whose threads show there and not in the thread list, or null until they are known. */
  grouped?: ReadonlySet<string> | null;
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
  onThink?(): void;
  actions: ThreadActions;
  /** Looks for words in what was said in the threads. */
  search?(words: string): Promise<ThreadHit[]>;
  /** Spec 70: the version of a downloaded update, waiting for a restart. */
  update?: string | null;
  onRestart?(): void;
}

export const SECTIONS: { label: string; statuses: ThreadStatus[] }[] = [
  { label: "Waiting for you", statuses: ["waiting"] },
  { label: "Problems", statuses: ["blocked", "stuck"] },
  { label: "In progress", statuses: ["running", "queued"] },
  { label: "Paused", statuses: ["paused"] },
  { label: "Recent", statuses: ["idle"] },
  { label: "Done", statuses: ["done"] },
];

/** The threads from top to bottom, for moving between them with the keyboard. */
export function sidebarOrder(rows: ThreadRow[]): ThreadRow[] {
  return SECTIONS.flatMap(({ statuses }) => rows.filter((row) => statuses.includes(row.status) && !row.older));
}

export function Section({ label, rows, current, actions }: { label: string; rows: ThreadRow[]; current: string | null; actions: ThreadActions }) {
  const [showOlder, setShowOlder] = useState(false);
  const older = rows.filter(row => {
    if (!row.older || row.meta.id === current) return false;
    const seen = read(`harness.thread.${row.meta.id}.result`);
    return !seen || seen === row.lastActivity;
  });
  const hidden = new Set(older);
  const recent = rows.filter(row => !hidden.has(row));
  if (rows.length === 0) return null;
  return (
    <section className="pb-3" aria-label={label}>
      {/* Each section's name sticks to the top while its threads pass under it. */}
      <h2 className="sticky top-0 z-10 -mx-1 flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium text-muted-foreground backdrop-blur-xl">
        {label} <span className="text-xs font-normal tabular-nums">{rows.length}</span>
      </h2>
      <ul className="flex flex-col gap-px">
        {(showOlder ? rows : recent).map((row) => (
          <Row key={row.meta.id} row={row} current={row.meta.id === current} actions={actions} />
        ))}
      </ul>
      {older.length > 0 && (
        <button
          type="button"
          className="flex items-center gap-1 rounded-md px-2.5 pt-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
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
        "flex h-8 pointer-coarse:h-10 pointer-coarse:min-w-10 pointer-coarse:justify-center items-center gap-2 rounded-lg px-2 text-sm text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground aria-[current=true]:bg-foreground/[0.07] aria-[current=true]:text-foreground [&_svg]:size-4.5",
        className,
      )}
    >
      {children}
    </button>
  );
}

const NO_PROJECTS: ReadonlySet<string> = new Set();

/** Spec 61: threads by where they stand, and the settings dialog at the foot. */
export function Sidebar({ git, projects, grouped = NO_PROJECTS, rows, current, page, version, onNew, canCompare, onTool, settingsOpen, onSettings, onShortcuts, onThink, actions, search, update = null, onRestart }: Props) {
  const hasDecisions = rows.some(row => row.decisions?.length);
  const [query, setQuery] = useState("");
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
      <div className="-mt-2 flex h-12 shrink-0 items-center px-2.5" data-tauri-drag-region>
        {/* The logo is the sidebar's first row, so the window needs no title strip. */}
        <span className="flex items-center gap-2 text-sm" data-tauri-drag-region title={version ? `Harness v${version}` : "Harness"}>
          <img src={logo} alt="" className="pointer-events-none size-5" />
          <span className="pointer-events-none font-heading font-semibold">Harness</span>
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
      <div className="mb-2 flex items-center gap-1 border-b border-foreground/8 pb-2">
        <label className="flex h-8 pointer-coarse:h-10 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2 text-muted-foreground hover:bg-foreground/5 focus-within:ring-1 focus-within:ring-ring/40">
          <IconSearch className="size-4 shrink-0" />
          <input id="thread-search" type="search" aria-keyshortcuts="Control+k" title="Search titles, folders and messages (Ctrl+K)" aria-label="Search threads" placeholder="Search" value={query} onChange={event => setQuery(event.target.value)}
            onKeyDown={event => { if (event.key === "Escape") setQuery(""); }}
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground" />
        </label>
        {canCompare && rows.some(row => row.activeWorkers?.length) && (
          <button type="button" onClick={() => onTool("conflicts")} aria-label="Compare active files" title="Compare active files"
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-foreground/5 hover:text-foreground"><IconFiles className="size-4" /></button>
        )}
        {git}
        {hasDecisions && (
          <button type="button" onClick={() => onTool("inbox")} aria-label="Open questions for you" title="Open questions for you"
            className="flex items-center gap-1.5 rounded-lg bg-amber-500/10 px-2.5 py-1.5 pointer-coarse:min-h-10 text-xs font-medium text-amber-900 hover:bg-amber-500/20 dark:text-amber-200">
            <IconInbox className="size-4" />
          </button>
        )}
      </div>
      <div className="fade-edges thin-scrollbar -mx-2 min-h-0 flex-1 overflow-y-auto px-2 pb-6">
        {!term && projects}
        {SECTIONS.map((section) => (
          <Section
            key={section.label}
            label={section.label}
            rows={matches.filter((row) => section.statuses.includes(row.status))}
            current={current}
            actions={actions}
          />
        ))}
        {said.length > 0 && (
          <section className="pb-3" aria-label="Found in messages">
            <h2 className="px-2.5 py-1.5 text-xs font-medium text-muted-foreground">Found in messages <span className="font-normal tabular-nums">{said.length}</span></h2>
            <ul className="flex flex-col gap-px">
              {said.map(({ row, excerpt }) => <Row key={row.meta.id} row={row} excerpt={excerpt} current={row.meta.id === current} actions={actions} />)}
            </ul>
          </section>
        )}
        {content.failed && <p className="px-2.5 py-2 text-xs text-muted-foreground">Could not search the messages.</p>}
        {term && !matches.length && !said.length && (
          <p className="px-2.5 py-2 text-xs text-muted-foreground" role="status">{content.searching ? "Searching messages…" : "No matching threads"}</p>
        )}
        {!term && grouped && rows.length === 0 && <p className="px-2.5 py-2 text-xs text-muted-foreground">No threads yet. Select New to start one.</p>}
      </div>
      <div className="flex items-center gap-1 border-t border-black/5 px-0.5 pt-1.5 dark:border-white/5">
        {/* Spec 64: Providers, Resources and Settings live in one dialog. */}
        <FootButton label="Open settings" title="Settings (Ctrl+,)" current={settingsOpen} onClick={onSettings}>
          <IconSettings /> Settings
        </FootButton>
        {!touch() && <FootButton label="Keyboard shortcuts" title="Keyboard shortcuts (Ctrl+/)" current={false} onClick={onShortcuts}>
          <IconKeyboard />
        </FootButton>}
        {onThink && (
          <FootButton label="Think aloud" title="Think aloud (Ctrl+J)" current={false} onClick={onThink}>
            <IconMicrophone />
          </FootButton>
        )}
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
