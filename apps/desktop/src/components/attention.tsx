import { useState } from "react";

import type { ThreadRow } from "@/contracts/ThreadRow";
import type { ThreadStatus } from "@/contracts/ThreadStatus";
import { projectPath } from "@/lib/project";
import { cn, message } from "@/lib/utils";
import { SECTIONS } from "./sidebar";
import { folderName, unread } from "./thread-row";
import { statusText, useMinute } from "./thread-status";
import { Button } from "./ui/button";

/** Threads that wait for the user. */
export const waitingCount = (rows: ThreadRow[]) => rows.filter(({ status }) => status === "waiting" || status === "blocked").length;

const URGENT: ThreadStatus[] = ["waiting", "blocked", "stuck"];
/** What stands still until the user does something. */
export const needsLook = ({ status }: ThreadRow) => URGENT.includes(status);

const DOT: Partial<Record<ThreadStatus, string>> = { waiting: "bg-amber-500", blocked: "bg-amber-500", stuck: "bg-red-500", idle: "bg-teal-600 dark:bg-teal-300" };
/** More options than this are read in the thread. */
const OPTIONS = 3;

interface Shared {
  /** The projects' names by id. */
  projects?: ReadonlyMap<string, string> | null;
  onOpen(id: string): void;
  onAnswer?(thread: string, card: string, answer: string): Promise<void>;
}

/** One thread. A question that is short enough is answered right here. */
function Card({ row, now, projects, onOpen, onAnswer }: Shared & { row: ThreadRow; now: number }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const ask = row.status === "waiting" ? row.decisions?.[0] : undefined;
  const options = onAnswer && ask && !ask.reviewInThread && ask.options.length <= OPTIONS ? ask.options : [];
  const home = (row.meta.member && projects?.get(row.meta.member.project)) ?? (row.status === "idle" && projectPath(row) ? folderName(projectPath(row)!) : undefined);
  const answer = (option: string) => {
    if (!onAnswer || !ask) return;
    setSending(true);
    setError("");
    onAnswer(row.meta.id, ask.id, option).catch((failure: unknown) => setError(message(failure))).finally(() => setSending(false));
  };
  return (
    <li className={cn("rounded-xl border bg-background/70", row.status === "waiting" && "border-amber-500/50")}>
      <button type="button" onClick={() => onOpen(row.meta.id)} className="flex min-h-12 w-full items-start gap-3 rounded-xl px-4 py-2.5 text-left hover:bg-foreground/[0.03]">
        <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOT[row.status] ?? "bg-primary")} />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm font-medium wrap-anywhere">{row.meta.title}</span>
          <span className={cn("text-xs text-muted-foreground wrap-anywhere", row.status === "running" ? "block truncate" : "line-clamp-2")}>{[home, statusText(row, now)].filter(Boolean).join(" · ")}</span>
        </span>
      </button>
      {options.length > 0 && (
        <div className="flex flex-wrap gap-2 pr-4 pb-3 pl-9" role="group" aria-label={`Answers to ${ask?.question ?? ""}`}>
          {options.map((option) => (
            <Button key={option} size="sm" variant="outline" disabled={sending} className={cn("h-auto min-h-7 max-w-full py-1 text-left font-normal whitespace-normal", option === ask?.recommended && "border-primary/60 dark:border-primary/60")} onClick={() => answer(option)}>
              {option}{option === ask?.recommended && <span className="text-xs text-muted-foreground max-sm:sr-only">Recommended</span>}
            </Button>
          ))}
        </div>
      )}
      {error && <p role="alert" className="pr-4 pb-3 pl-9 text-sm wrap-anywhere text-destructive">{error}</p>}
    </li>
  );
}

/** The threads that need a look, in the sidebar's order. */
export function Attention({ statuses, rows: all, hold = false, className, ...shared }: Shared & {
  statuses: ThreadStatus[];
  rows: ThreadRow[];
  /** While the user writes, a new thread waits outside the list, so that the field under it stays where it is. */
  hold?: boolean;
  className?: string;
}) {
  const [held, setHeld] = useState<ReadonlySet<string> | null>(null);
  if (hold && !held) setHeld(new Set(all.filter(needsLook).map(({ meta }) => meta.id)));
  if (!hold && held) setHeld(null);
  const rows = held ? all.filter(({ meta }) => held.has(meta.id)) : all;
  const sections = [
    ...SECTIONS.filter((section) => section.statuses.some((status) => status !== "idle" && statuses.includes(status)))
      .map(({ label, statuses }) => ({ label, rows: rows.filter(({ status }) => statuses.includes(status)) })),
    ...(statuses.includes("idle") ? [{ label: "New results", rows: rows.filter((row) => unread(row)) }] : []),
  ].filter((section) => section.rows.length > 0);
  const now = useMinute(sections.some(({ rows }) => rows.some(({ status }) => status === "running")));
  if (!sections.length) return null;
  return (
    <div className={cn("mx-auto flex w-full max-w-3xl flex-col gap-5 px-5", className)}>
      {sections.map(({ label, rows }) => (
        <section key={label} aria-label={label}>
          <h2 className={cn("px-1 pb-2", label === "Waiting for you" ? "font-heading text-lg leading-tight font-semibold" : "text-sm font-medium text-muted-foreground")}>{label}</h2>
          <ul className="flex flex-col gap-2">
            {rows.slice(0, 5).map((row) => <Card key={row.meta.id} row={row} now={now} {...shared} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}
