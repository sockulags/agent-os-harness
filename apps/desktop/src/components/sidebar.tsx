import { ContextMenu } from "@base-ui/react/context-menu";
import { Menu } from "@base-ui/react/menu";
import {
  IconLayoutDashboard,
  IconInbox,
  IconArchive,
  IconRepeat,
  IconChevronRight,
  IconDots,
  IconFolderOpen,
  IconPencil,
  IconPin,
  IconPinnedOff,
  IconPlayerStop,
  IconPlus,
  IconSettings,
} from "@tabler/icons-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import type { MissionView } from "./mission-control";
import type { ThreadRow } from "@/contracts/ThreadRow";
import type { ThreadStatus } from "@/contracts/ThreadStatus";
import { SELECTED } from "@/lib/glass";
import { cn } from "@/lib/utils";
import logo from "@/assets/agent-os.svg";

export type SidebarPage = "new" | null;

export interface ThreadActions {
  open(id: string): void;
  rename(id: string, title: string): void;
  pin(id: string, pinned: boolean): void;
  archive(id: string): void;
  stop(id: string): void;
  openFolder(id: string): void;
  /** Spec 70: a new thread with the same project and first message. */
  rerun(id: string): void;
}

interface Props {
  rows: ThreadRow[];
  /** The open thread, raised as a glass card. */
  current: string | null;
  page: SidebarPage;
  version: string | null;
  onNew(): void;
  onOverview(view: MissionView): void;
  /** Whether the settings dialog is open. */
  settingsOpen: boolean;
  onSettings(): void;
  actions: ThreadActions;
  /** Spec 70: the version of a downloaded update, waiting for a restart. */
  update?: string | null;
  onRestart?(): void;
}

const SECTIONS: { label: string; statuses: ThreadStatus[] }[] = [
  { label: "Waiting for you", statuses: ["waiting", "blocked", "stuck"] },
  { label: "In progress", statuses: ["running"] },
  { label: "Done", statuses: ["done"] },
];

/** The last part of a Windows or POSIX path. */
export function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

const MENU_POPUP =
  "z-50 min-w-44 origin-(--transform-origin) rounded-2xl bg-popover/80 p-1 text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/5 outline-none backdrop-blur-2xl backdrop-saturate-150 dark:ring-foreground/10";
const MENU_ITEM =
  "flex cursor-default items-center gap-2 rounded-xl px-2.5 py-1.5 outline-none select-none data-highlighted:bg-foreground/10 [&_svg]:size-4 [&_svg]:text-muted-foreground";

/** Three bars that rise and fall while a thread works. */
function Meter({ active }: { active: boolean }) {
  return (
    <span className="meter" data-active={active || undefined} role="img" aria-label="working">
      <i />
      <i />
      <i />
    </span>
  );
}

function Mark({ row, current }: { row: ThreadRow; current: boolean }) {
  if (row.status === "running") return <Meter active={current} />;
  if (row.status === "done") return null;
  const stuck = row.status === "stuck";
  return (
    <span
      role="img"
      aria-label={row.status === "blocked" ? "verification blocked" : stuck ? "stuck" : `${row.questions} ${row.questions === 1 ? "question" : "questions"}`}
      className={cn(
        "flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[0.625rem] font-semibold",
        stuck ? "bg-red-500/15 text-red-600 dark:text-red-400" : "bg-amber-500/15 text-amber-700 dark:text-amber-400",
      )}
    >
      {stuck || row.status === "blocked" ? "!" : row.questions}
    </span>
  );
}

type Item = { label: string; icon: ReactNode; run(): void };

/** One menu for ⋯ and right-click, so a thread offers the same things either way. */
function menuItems(row: ThreadRow, actions: ThreadActions, startRename: () => void): Item[] {
  const id = row.meta.id;
  const items: Item[] = [
    row.meta.pinned
      ? { label: "Unpin", icon: <IconPinnedOff />, run: () => actions.pin(id, false) }
      : { label: "Pin", icon: <IconPin />, run: () => actions.pin(id, true) },
    { label: "Rename", icon: <IconPencil />, run: startRename },
  ];
  if (row.status === "running") items.push({ label: "Stop", icon: <IconPlayerStop />, run: () => actions.stop(id) });
  items.push({ label: "Run again", icon: <IconRepeat />, run: () => actions.rerun(id) });
  if (row.meta.project) items.push({ label: "Open folder", icon: <IconFolderOpen />, run: () => actions.openFolder(id) });
  if (row.status !== "running") items.push({ label: "Archive", icon: <IconArchive />, run: () => actions.archive(id) });
  return items;
}

function RenameField({ title, onDone }: { title: string; onDone(title: string | null): void }) {
  const [value, setValue] = useState(title);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.select(), []);
  return (
    <input
      ref={input}
      aria-label="Thread title"
      className="w-full min-w-0 rounded-md bg-transparent text-sm leading-5 font-medium outline-none ring-1 ring-ring/40"
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => onDone(value.trim() && value.trim() !== title ? value.trim() : null)}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          event.stopPropagation();
          onDone(null);
        }
      }}
    />
  );
}

function Row({ row, current, actions }: { row: ThreadRow; current: boolean; actions: ThreadActions }) {
  const [renaming, setRenaming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const items = menuItems(row, actions, () => setRenaming(true));
  const compact = row.status === "done" && !current && !row.meta.pinned && !renaming;
  const attention = row.status === "waiting" || row.status === "blocked" || row.status === "stuck";
  const hideForActions = "group-hover/row:hidden group-focus-within/row:hidden";
  const project = row.meta.project ? folderName(row.meta.project) : "No project";
  const quiet = "flex size-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground [&_svg]:size-3.5";
  return (
    <li>
      <ContextMenu.Root>
        <ContextMenu.Trigger
          className={cn(
            "group/row relative flex rounded-lg px-2.5 py-1.5 transition-colors duration-150",
            current ? cn(SELECTED, "before:absolute before:inset-y-3 before:left-0 before:w-0.5 before:rounded-full before:bg-teal-600 dark:before:bg-teal-300") : "hover:bg-black/[0.035] dark:hover:bg-white/[0.05]",
            menuOpen && !current && "bg-black/[0.035] dark:bg-white/[0.05]",
          )}
        >
          {/* The whole row opens the thread; the quick buttons sit above it. */}
          {!renaming && (
            <button
              type="button"
              className="absolute inset-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              aria-label={row.meta.title}
              title={compact ? `${row.meta.title} · ${row.meta.project ?? project}` : undefined}
              aria-current={current}
              onClick={() => actions.open(row.meta.id)}
            />
          )}
          <span className={cn("pointer-events-none flex min-w-0 flex-1", compact ? "items-center justify-between gap-2 text-muted-foreground" : "flex-col gap-0.5")}>
            {renaming ? (
              <span className="pointer-events-auto">
                <RenameField
                  title={row.meta.title}
                  onDone={(title) => {
                    setRenaming(false);
                    if (title) actions.rename(row.meta.id, title);
                  }}
                />
              </span>
            ) : (
              <span className={cn("text-sm leading-5", attention || current ? "line-clamp-2 font-medium wrap-anywhere" : "truncate")} title={row.meta.title}>
                {row.meta.pinned && <IconPin className="mr-1 inline size-3 -translate-y-px text-muted-foreground" aria-label="pinned" />}
                {row.meta.title}
              </span>
            )}
            <span className={cn("flex h-4 items-center gap-1.5 text-xs text-muted-foreground", compact && "max-w-[40%] shrink-0")}>
              <span className={cn("min-w-0 truncate", compact ? (menuOpen ? "hidden" : hideForActions) : "flex-1")} title={row.meta.project ?? undefined}>
                {project}
              </span>
              <span className={cn("flex items-center", menuOpen ? "hidden" : hideForActions)}>
                <Mark row={row} current={current} />
              </span>
              <span
                className={cn(
                  "pointer-events-auto relative -mr-1 items-center",
                  menuOpen ? "flex" : "hidden group-hover/row:flex group-focus-within/row:flex",
                )}
              >
                {row.status !== "running" && (
                  <button type="button" className={quiet} aria-label={`Archive ${row.meta.title}`} title="Archive" onClick={() => actions.archive(row.meta.id)}>
                    <IconArchive />
                  </button>
                )}
                <Menu.Root open={menuOpen} onOpenChange={setMenuOpen}>
                  <Menu.Trigger className={quiet} aria-label={`More for ${row.meta.title}`} title="More">
                    <IconDots />
                  </Menu.Trigger>
                  <Menu.Portal>
                    <Menu.Positioner className="z-50 outline-none" align="end" sideOffset={4}>
                      <Menu.Popup className={MENU_POPUP}>
                        {items.map((item) => (
                          <Menu.Item key={item.label} className={MENU_ITEM} onClick={item.run}>
                            {item.icon}
                            {item.label}
                          </Menu.Item>
                        ))}
                      </Menu.Popup>
                    </Menu.Positioner>
                  </Menu.Portal>
                </Menu.Root>
              </span>
            </span>
          </span>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Positioner className="z-50 outline-none">
            <ContextMenu.Popup className={MENU_POPUP} aria-label={`Thread ${row.meta.title}`}>
              {items.map((item) => (
                <ContextMenu.Item key={item.label} className={MENU_ITEM} onClick={item.run}>
                  {item.icon}
                  {item.label}
                </ContextMenu.Item>
              ))}
            </ContextMenu.Popup>
          </ContextMenu.Positioner>
        </ContextMenu.Portal>
      </ContextMenu.Root>
    </li>
  );
}

function Section({ label, rows, current, actions }: { label: string; rows: ThreadRow[]; current: string | null; actions: ThreadActions }) {
  const [showOlder, setShowOlder] = useState(false);
  const recent = rows.filter((row) => !row.older || row.meta.id === current);
  const older = rows.filter((row) => row.older && row.meta.id !== current);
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
          {showOlder ? "Hide older" : `${older.length} older than a day`}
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
        "flex h-8 items-center gap-2 rounded-lg px-2 text-sm text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground aria-[current=true]:bg-foreground/[0.07] aria-[current=true]:text-foreground [&_svg]:size-4.5",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Spec 61: threads by where they stand, and the settings dialog at the foot. */
export function Sidebar({ rows, current, page, version, onNew, onOverview, settingsOpen, onSettings, actions, update = null, onRestart }: Props) {
  const hasDecisions = rows.some(row => row.decisions?.length);
  return (
    <nav className="flex min-h-0 flex-1 flex-col p-2 text-foreground" aria-label="Threads">
      <div className="-mt-2 flex h-12 shrink-0 items-center px-2.5" data-tauri-drag-region>
        {/* The logo is the sidebar's first row, so the window needs no title strip. */}
        <span className="flex items-center gap-2 text-sm" data-tauri-drag-region title={version ? `Agent OS v${version}` : "Agent OS"}>
          <img src={logo} alt="" className="pointer-events-none size-5" />
          <span className="pointer-events-none font-heading font-semibold">Agent OS</span>
        </span>
        <button
          type="button"
          aria-label="New thread"
          title="New thread (Ctrl+N)"
          aria-current={page === "new"}
          onClick={onNew}
          className="ml-auto flex h-7 items-center gap-1 rounded-lg bg-background/70 px-2 text-xs font-medium shadow-xs ring-1 ring-foreground/10 transition-colors hover:bg-background"
        >
          <IconPlus className="size-3.5" /> New
        </button>
      </div>
      <div className="mb-2 flex items-center gap-1 border-b border-foreground/8 pb-2">
        <button type="button" onClick={() => onOverview("overview")} className="flex flex-1 items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-medium hover:bg-foreground/5">
          <IconLayoutDashboard className="size-4 text-teal-700 dark:text-teal-300" />
          Mission Control
        </button>
        {hasDecisions && (
          <button type="button" onClick={() => onOverview("inbox")} aria-label="Open decision inbox"
            className="flex items-center gap-1.5 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-500/20 dark:text-amber-200">
            <IconInbox className="size-4" /> Inbox
          </button>
        )}
      </div>
      <div className="fade-edges thin-scrollbar -mx-2 min-h-0 flex-1 overflow-y-auto px-2 pb-6">
        {SECTIONS.map((section) => (
          <Section
            key={section.label}
            label={section.label}
            rows={rows.filter((row) => section.statuses.includes(row.status))}
            current={current}
            actions={actions}
          />
        ))}
        {rows.length === 0 && <p className="px-2.5 py-2 text-xs text-muted-foreground">No threads yet. Select New to start one.</p>}
      </div>
      <div className="flex items-center gap-1 border-t border-black/5 px-0.5 pt-1.5 dark:border-white/5">
        {/* Spec 64: Providers, Resources and Settings live in one dialog. */}
        <FootButton label="Open settings" title="Settings (Ctrl+,)" current={settingsOpen} onClick={onSettings}>
          <IconSettings /> Settings
        </FootButton>
        {update && (
          <button
            type="button"
            onClick={onRestart}
            title={`Version ${update} is downloaded. Restart to use it; it also installs when you close the app.`}
            className="ml-auto flex h-7 items-center gap-1.5 rounded-lg px-2 text-xs text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground"
          >
            <span className="size-1.5 rounded-full bg-primary" aria-hidden />
            Restart for {update}
          </button>
        )}
      </div>
    </nav>
  );
}
