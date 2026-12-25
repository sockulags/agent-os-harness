import type { ThreadRow } from "@/contracts/ThreadRow";
import { cn } from "@/lib/utils";
import { statusText, useMinute } from "./thread-status";

const FIRST = ["waiting", "blocked", "stuck", "running"];

/** Threads that wait for the user. */
export const waitingCount = (rows: ThreadRow[]) => rows.filter(({ status }) => status === "waiting" || status === "blocked").length;

/** What goes on, on a screen with no room for the thread list. A project's threads show under the project. */
export function Attention({ rows, grouped, onOpen }: { rows: ThreadRow[]; grouped?: ReadonlySet<string> | null; onOpen(id: string): void }) {
  const active = rows.filter(({ status, meta }) => FIRST.includes(status) && !(meta.member && grouped?.has(meta.member.project))).sort((a, b) => FIRST.indexOf(a.status) - FIRST.indexOf(b.status)).slice(0, 5);
  const now = useMinute(active.some(({ status }) => status === "running"));
  if (!active.length) return null;
  return (
    <section aria-label="Going on now" className="mx-auto w-full max-w-3xl px-5 pb-8">
      <h2 className="px-1 pb-2 text-xs font-medium text-muted-foreground">Going on now</h2>
      <ul className="flex flex-col gap-2">
        {active.map((row) => (
          <li key={row.meta.id}>
            <button type="button" onClick={() => onOpen(row.meta.id)}
              className="flex min-h-14 w-full items-center gap-3 rounded-xl border bg-background/70 px-4 py-2 text-left">
              <span aria-hidden className={cn("size-2 shrink-0 rounded-full", row.status === "running" ? "bg-primary" : row.status === "stuck" ? "bg-red-500" : "bg-amber-500")} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{row.meta.title}</span>
                <span className="block truncate text-xs text-muted-foreground">{statusText(row, now)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
