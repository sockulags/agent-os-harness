import type { ThreadRow } from "@/contracts/ThreadRow";

/** The project a thread belongs to. A separate worktree belongs to the folder it came from. */
export function projectPath(row: ThreadRow): string | null {
  return row.origin ?? row.meta.project;
}

/** A thread's own worktree. It is a place to work, never a project of its own. */
export function isThreadCopy(path: string): boolean {
  return /[\\/]thread-worktrees[\\/]thread-[^\\/]+/.test(path);
}

/** Every project the threads belong to, in the order of the rows. */
export function recentProjects(rows: ThreadRow[]): string[] {
  const paths = rows.flatMap((row) => projectPath(row) ?? []);
  return [...new Set(paths)].filter((path) => !isThreadCopy(path));
}
