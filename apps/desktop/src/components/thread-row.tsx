import { ContextMenu } from "@base-ui/react/context-menu";
import { Menu } from "@base-ui/react/menu";
import {
  IconArchive, IconCheck, IconClock, IconDots, IconFolderOpen, IconFolderSymlink, IconPencil, IconPin, IconPinnedOff,
  IconPlayerPause, IconPlayerStop, IconRepeat, IconRestore,
} from "@tabler/icons-react";
import { memo, type ReactNode, useEffect, useMemo, useRef, useState } from "react";

import type { ThreadRow } from "@/contracts/ThreadRow";
import { SELECTED } from "@/lib/glass";
import { projectPath } from "@/lib/project";
import { isLater, openDecisions } from "@/lib/later";
import { touch } from "@/lib/touch";
import { cn } from "@/lib/utils";
import { read, write } from "../pages/localDraft";
import { duration, plain, statusDetail, useMinute } from "./thread-status";

export interface ThreadActions {
  open(id: string): void;
  rename(id: string, title: string): void;
  mark(row: ThreadRow, done: boolean): void;
  pin(id: string, pinned: boolean): void;
  archive(id: string): void;
  stop(id: string): void;
  openFolder(id: string): void;
  /** Asks which project the thread belongs in. */
  move?(row: ThreadRow): void;
  /** Spec 70: a new thread with the same folder and first message. */
  rerun(id: string): void;
}

/** The last part of a Windows or POSIX path. */
export function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

const MENU_POPUP =
  "z-50 min-w-44 origin-(--transform-origin) rounded-2xl bg-popover/90 p-1 text-sm text-popover-foreground shadow-xl ring-1 ring-foreground/10 outline-none backdrop-blur-2xl backdrop-saturate-150 dark:ring-foreground/15";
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

/** It finished since the user last had it open. */
export function unread({ status, meta, lastActivity }: ThreadRow): boolean {
  const seen = status === "idle" ? read(`harness.thread.${meta.id}.result`) : "";
  return seen !== "" && seen !== lastActivity;
}

/** Something waits for an answer: a dot, or how many when it is more than one. */
export function Asks({ count, label = `${count} ${count === 1 ? "question" : "questions"}` }: { count: number; label?: string }) {
  return count > 1
    ? <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-xs leading-none font-semibold text-black tabular-nums" role="img" aria-label={label}>{count}</span>
    : <span className="mr-1 size-2 rounded-full bg-amber-500" role="img" aria-label={label} />;
}

export function Mark({ row, current }: { row: ThreadRow; current: boolean }) {
  const key = `harness.thread.${row.meta.id}.result`;
  const seen = read(key);
  useEffect(() => {
    // Baseline older installs once. A running thread can finish in the background.
    if (row.status === "running") {
      if (seen !== "pending") write(key, "pending");
    } else if (row.status === "idle" && (current || !seen) && seen !== row.lastActivity) {
      write(key, row.lastActivity);
    }
  }, [current, key, seen, row.status, row.lastActivity]);
  if (row.status === "done") return <IconCheck className="size-4 text-muted-foreground" aria-label="Marked done" />;
  if (row.status === "running") return <>
    {!!row.activeWorkers?.length && <span className="text-muted-foreground" aria-label="Active agents">{row.activeWorkers.length}</span>}
    {current && <Meter active />}
  </>;
  if (row.status === "queued") return <IconClock className="size-4 text-muted-foreground" aria-label="Queued" title="The message waits for its time, or until the project folder and a thread place are free" />;
  if (row.status === "paused") return <IconPlayerPause className="size-4 text-muted-foreground" aria-label="Paused" />;
  if (row.status === "idle") return !current && unread(row)
    ? <IconCheck className="size-4 text-teal-700 dark:text-teal-300" stroke={2.5} role="img" aria-label="Unread result" title="Finished since you last looked" /> : null;
  if (isLater(row)) return <span className="mr-1 size-2 rounded-full ring-1 ring-muted-foreground ring-inset" role="img" aria-label="Put off for later" />;
  if (row.status === "waiting") return <Asks count={openDecisions(row).length || 1} />;
  const stuck = row.status === "stuck";
  return (
    <span
      role="img"
      aria-label={stuck ? "stuck" : "verification blocked"}
      className="flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500/15 px-1 text-xs font-semibold text-red-600 dark:text-red-400"
    >
      !
    </span>
  );
}

export type Item = { label: string; icon: ReactNode; run(): void };

/** One menu for ⋯ and right-click, so a thread offers the same things either way. */
export function menuItems(row: ThreadRow, actions: ThreadActions, startRename: () => void): Item[] {
  const id = row.meta.id;
  const items: Item[] = [
    row.meta.pinned
      ? { label: "Unpin", icon: <IconPinnedOff />, run: () => actions.pin(id, false) }
      : { label: "Pin", icon: <IconPin />, run: () => actions.pin(id, true) },
    { label: "Rename", icon: <IconPencil />, run: startRename },
  ];
  if (row.status === "done") items.push({ label: "Reopen", icon: <IconRestore />, run: () => actions.mark(row, false) });
  if (["idle", "blocked", "stuck"].includes(row.status)) items.push({ label: "Mark as done", icon: <IconCheck />, run: () => actions.mark(row, true) });
  if (row.status === "running") items.push({ label: "Stop", icon: <IconPlayerStop />, run: () => actions.stop(id) });
  items.push({ label: "Run again", icon: <IconRepeat />, run: () => actions.rerun(id) });
  const { move } = actions;
  if (move && !row.meta.member?.chat) items.push({ label: "Move to project…", icon: <IconFolderSymlink />, run: () => move(row) });
  if (row.meta.project && !touch()) items.push({ label: "Open folder", icon: <IconFolderOpen />, run: () => actions.openFolder(id) });
  if (row.status !== "running" && row.status !== "queued") items.push({ label: "Archive", icon: <IconArchive />, run: () => actions.archive(id) });
  return items;
}

export function RenameField({ title, onDone }: { title: string; onDone(title: string | null): void }) {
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

/** `text` with the words searched for marked. */
function Marked({ text, mark }: { text: string; mark?: string }) {
  const at = mark ? text.toLowerCase().indexOf(mark) : -1;
  if (!mark || at < 0) return text;
  return <>{text.slice(0, at)}<mark className="rounded-sm bg-teal-500/25 text-inherit">{text.slice(at, at + mark.length)}</mark>{text.slice(at + mark.length)}</>;
}

/** One thread: its title, and where it stands under it. An idle thread keeps to its title, and the tooltip has the folder. */
export const Row = memo(function Row({ row, home, quiet: untold = false, current, actions, excerpt, mark }: { mark?: string; /** The project it belongs to, where the list does not say. */ home?: string; /** What is asked stands beside the list already. */ quiet?: boolean; row: ThreadRow; current: boolean; actions: ThreadActions; excerpt?: string }) {
  const [renaming, setRenaming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const items = useMemo(() => menuItems(row, actions, () => setRenaming(true)), [row, actions]);
  const compact = row.status === "idle" && !row.meta.pinned && !renaming;
  const later = isLater(row);
  const attention = later || row.status === "waiting" || row.status === "blocked" || row.status === "stuck";
  const minute = useMinute(row.status === "running");
  const detail = statusDetail(row, minute);
  const working = row.status === "running" && !excerpt;
  const activity = working && [row.steps && `${row.steps.done}/${row.steps.total} steps`, row.now && plain(row.now)].filter(Boolean).join(" · ");
  const text = working ? activity : untold && attention ? null : detail;
  const second = excerpt ?? text;
  // The menu takes the place of the mark, so the words keep their lines and stay readable when the pointer passes.
  const hideForActions = "group-hover/row:invisible group-focus-within/row:invisible";
  const path = projectPath(row);
  const project = path ? folderName(path) : "No folder";
  const quiet = "flex size-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground [&_svg]:size-3.5";
  const menu = useMemo(() => (
    <Menu.Root open={menuOpen} onOpenChange={setMenuOpen}>
      <Menu.Trigger className={quiet} aria-label={`More for ${row.meta.title}`} title="More">
        <IconDots />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="phone-sheet z-50 outline-none" align="end" sideOffset={4}>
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
  ), [menuOpen, quiet, row.meta.title, items]);
  const context = useMemo(() => (
    <ContextMenu.Portal>
      <ContextMenu.Positioner className="phone-sheet z-50 outline-none">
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
  ), [row.meta.title, items]);
  return (
    <li>
      <ContextMenu.Root>
        <ContextMenu.Trigger
          className={cn(
            "group/row relative flex rounded-lg px-2.5 py-1.5 pointer-coarse:py-2.5 transition-colors duration-150",
            current ? cn(SELECTED, "before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-teal-600 dark:before:bg-teal-300") : "hover:bg-black/[0.035] dark:hover:bg-white/[0.05]",
            menuOpen && !current && "bg-black/[0.035] dark:bg-white/[0.05]",
          )}
        >
          {/* The whole row opens the thread; the quick buttons sit above it. */}
          {!renaming && (
            <button
              type="button"
              className="absolute inset-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              aria-label={row.meta.title}
              title={[row.meta.title, path ?? project, detail, row.now].filter(Boolean).join(" · ")}
              aria-current={current}
              onClick={() => actions.open(row.meta.id)}
            />
          )}
          <span className={cn("pointer-events-none flex min-w-0 flex-1", "items-center justify-between gap-2", compact && !current && !second && !unread(row) && "text-muted-foreground")}>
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
              <span className="min-w-0 flex-1">
                <span className={cn("text-sm leading-5", attention || working ? "line-clamp-2 wrap-anywhere" : "block truncate", attention && !later && "font-medium")} title={row.meta.title}>
                  <Marked text={row.meta.title} mark={mark} />
                </span>
                {second && (
                  <span className="flex min-w-0 gap-1 text-sm leading-5 text-muted-foreground">
                    {excerpt ? <span className="line-clamp-2 wrap-anywhere"><Marked text={excerpt} mark={mark} /></span> : <>
                      {/* A question or a problem says more than the folder, which the row's tooltip has. */}
                      {!attention && !working && <><span className="max-w-[45%] shrink-0 truncate">{project}</span><span aria-hidden>·</span></>}
                      <span className={cn("min-w-0", attention ? "line-clamp-2 wrap-anywhere" : "truncate")} data-thread-status>{[home, text].filter(Boolean).join(" · ")}</span>
                    </>}
                  </span>
                )}
              </span>
            )}
            <span className="flex h-4 min-w-5 shrink-0 items-center justify-end gap-1.5 text-sm tabular-nums text-muted-foreground">
              <span className={cn("flex shrink-0 items-center empty:hidden", menuOpen ? "invisible" : hideForActions)}>
                {working && row.turnStartedAt && <span className="[&+*]:ml-1.5">{duration(row.turnStartedAt, minute)?.replace(/ h .*/, " h")}</span>}
                {row.meta.pinned && <IconPin className="size-3.5 text-muted-foreground [&+*]:ml-1.5" aria-label="pinned" />}
                <Mark row={row} current={current} />
              </span>
              <span
                className={cn(
                  "pointer-events-auto absolute inset-y-px right-1.5 items-center",
                  menuOpen ? "flex" : "hidden group-hover/row:flex group-focus-within/row:flex",
                )}
              >
                {menu}
              </span>
            </span>
          </span>
        </ContextMenu.Trigger>
        {context}
      </ContextMenu.Root>
    </li>
  );
});
