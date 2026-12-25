import { IconCheck, IconChevronRight } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";

import type { ThreadRow } from "@/contracts/ThreadRow";
import type { ThreadStatus } from "@/contracts/ThreadStatus";
import { projectPath } from "@/lib/project";
import { cn, message } from "@/lib/utils";
import { SECTIONS } from "./sidebar";
import { folderName, unread } from "./thread-row";
import { duration, statusDetail, statusText, useMinute } from "./thread-status";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

const needsAnswer = ({ status }: ThreadRow) => status === "waiting" || status === "blocked";
/** The rows as they will be once these answers have gone, so that the counts follow the tap and not the wait for an Undo. */
export const withAnswers = (rows: ThreadRow[], answered: ReadonlySet<string>): ThreadRow[] => answered.size === 0 ? rows : rows.map((row) =>
  !answered.has(row.meta.id) || row.status !== "waiting" ? row
    : row.questions > 1 ? { ...row, questions: row.questions - 1, decisions: row.decisions?.slice(1) } : { ...row, status: "running", questions: 0, decisions: undefined });

/** Threads that wait for the user. */
export const waitingCount = (rows: ThreadRow[]) => rows.filter(needsAnswer).length;

const URGENT: ThreadStatus[] = ["waiting", "blocked", "stuck"];
/** What stands still until the user does something. */
export const needsLook = ({ status }: ThreadRow) => URGENT.includes(status);

const DOT: Partial<Record<ThreadStatus, string>> = { waiting: "bg-amber-500", blocked: "bg-amber-500", stuck: "bg-red-500" };
/** An answer given here goes after this many milliseconds, so that a slip of the finger can be taken back. */
const UNDO = 5000;
/** More options than this are read in the thread. */
const OPTIONS = 3;

interface Shared {
  /** The projects' names by id. */
  projects?: ReadonlyMap<string, string> | null;
  onOpen(id: string): void;
  /** An answer is chosen, or taken back. */
  onPick?(thread: string, chosen: boolean): void;
  onAnswer?(thread: string, card: string, answer: string): Promise<void>;
  /** Asks a stopped thread to go on. */
  onResume?(thread: string): Promise<void>;
}

/** One thread. A question that is short enough is answered right here. */
function Card({ row, now, projects, onOpen, onAnswer, onPick, onResume, onDone }: Shared & { row: ThreadRow; now: number; onDone(row: ThreadRow, words: string): void }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  /** The user's own answer while it is written. */
  const [own, setOwn] = useState<string | null>(null);
  const later = useRef<() => void>(null);
  useEffect(() => {
    if (picked === null) return;
    const go = () => { later.current?.(); later.current = null; };
    const timer = window.setTimeout(go, UNDO);
    window.addEventListener("pagehide", go);
    // Leaving the page is no undo.
    return () => { window.clearTimeout(timer); window.removeEventListener("pagehide", go); go(); };
  }, [picked]);
  const ask = row.status === "waiting" ? row.decisions?.[0] : undefined;
  const options = onAnswer && ask && !ask.reviewInThread && ask.options.length <= OPTIONS ? ask.options : [];
  const home = (row.meta.member && projects?.get(row.meta.member.project)) ?? (projectPath(row) ? folderName(projectPath(row)!) : undefined);
  // What is asked, or what went wrong, is what the user came to read. Whose it is stands over it.
  const matter = ask ? ask.question : statusText(row, now) ?? row.meta.title;
  const from = [row.questions > 1 && `Question 1 of ${row.questions}`, home, row.meta.title].filter(Boolean).join(" · ");
  const waited = duration(ask?.askedAt, now);
  const send = (sent: Promise<void>, words: string) => {
    setSending(true);
    setError("");
    sent.then(() => onDone(row, words), (failure: unknown) => setError(message(failure))).finally(() => { setSending(false); setPicked(null); onPick?.(row.meta.id, false); });
  };
  const pick = (option: string) => {
    if (!onAnswer || !ask) return;
    later.current = () => send(onAnswer(row.meta.id, ask.id, option), `You answered: ${option}`);
    setPicked(option);
    onPick?.(row.meta.id, true);
  };
  return (
    <li className={cn("rounded-xl border bg-background/70", row.status === "waiting" && picked === null && "border-amber-500/50")}>
      <button type="button" title="Open the thread" onClick={() => onOpen(row.meta.id)} className="flex w-full flex-col gap-0.5 rounded-xl px-3 py-2.5 text-left hover:bg-foreground/[0.03] sm:px-4">
        <span className="flex w-full items-center gap-2 text-xs text-muted-foreground">
          {needsAnswer(row) ? <span aria-hidden className={cn("size-2 shrink-0 rounded-full", picked === null ? "bg-amber-500" : "bg-muted-foreground/40")} /> : <span aria-hidden className="grid size-4 shrink-0 place-items-center rounded-full bg-red-500/15 font-semibold text-red-600 dark:text-red-400">!</span>}
          <span className="min-w-0 flex-1 truncate">{from}</span>
          <span className="flex shrink-0 items-center gap-0.5">{waited && <span className="mr-1.5 tabular-nums">{waited}</span>}<span className="max-sm:sr-only">Open</span><IconChevronRight className="size-3.5" aria-hidden /></span>
        </span>
        <span className="line-clamp-3 font-medium wrap-anywhere">{matter}</span>
        {/* Why it is asked, so that it can be answered from here. */}
        {ask && !ask.approval && row.result && <span className="line-clamp-2 text-sm text-muted-foreground wrap-anywhere max-sm:line-clamp-3">{row.result}</span>}
      </button>
      {picked !== null && (
        <p role="status" className="flex items-center gap-2 px-3 pb-3 sm:px-4 text-sm">
          <IconCheck className="size-4 shrink-0 text-primary" aria-hidden /><span className="min-w-0 wrap-anywhere"><span className="text-muted-foreground">You answered:</span> {picked}</span>
          {!sending && <Button size="sm" variant="outline" className="ml-auto" onClick={() => { later.current = null; setPicked(null); onPick?.(row.meta.id, false); }}>Undo</Button>}
        </p>
      )}
      {picked === null && options.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-3 pb-3 sm:gap-2 sm:px-4" role="group" aria-label={`Answers to ${ask?.question ?? ""}`}>
          {options.map((option) => (
            <Button key={option} size="sm" variant="outline" disabled={sending} className={cn("h-auto min-h-7 max-w-full px-2 py-1 max-sm:gap-1 sm:px-3 text-left font-normal whitespace-normal")} onClick={() => pick(option)}>
              {option}{option === ask?.recommended && <span className="text-xs font-medium text-teal-700 dark:text-teal-300">Recommended</span>}
            </Button>
          ))}
          {own === null && <Button size="sm" variant="ghost" className="h-auto min-h-7 px-2 py-1 font-normal text-muted-foreground max-sm:hidden" onClick={() => setOwn("")}>Other answer</Button>}
        </div>
      )}
      {picked === null && own !== null && options.length > 0 && (
        <form className="flex gap-2 px-3 pb-3 sm:px-4" onSubmit={(event) => { event.preventDefault(); if (own.trim()) pick(own.trim()); }}>
          <Input autoFocus aria-label={`Your answer to ${ask?.question ?? ""}`} placeholder="Your answer" value={own} onChange={(event) => setOwn(event.target.value)} />
          <Button type="submit" variant="outline" disabled={!own.trim()}>Answer</Button>
        </form>
      )}
      {picked === null && row.status === "waiting" && options.length === 0 && (
        <div className="flex px-3 pb-3 sm:px-4">
          <Button size="sm" variant="outline" onClick={() => onOpen(row.meta.id)}>{ask?.approval ? "Review" : "Answer in the thread"}</Button>
        </div>
      )}
      {row.status === "stuck" && onResume && (
        <div className="flex gap-2 px-3 pb-3 sm:px-4">
          <Button size="sm" variant="outline" disabled={sending} aria-label={`Try ${row.meta.title} again`} onClick={() => send(onResume(row.meta.id), "The agent tries again")}>Try again</Button>
        </div>
      )}
      {error && <p role="alert" className="px-3 pb-3 sm:px-4 text-sm wrap-anywhere text-destructive">{error}</p>}
    </li>
  );
}

/** A thread that needs nothing: one line. */
function Line({ row, now, projects, onOpen }: Pick<Shared, "projects" | "onOpen"> & { row: ThreadRow; now: number }) {
  const path = projectPath(row);
  const home = (row.meta.member && projects?.get(row.meta.member.project)) ?? (path ? folderName(path) : undefined);
  return (
    <li>
      <button type="button" onClick={() => onOpen(row.meta.id)} className="flex min-h-9 w-full items-center gap-3 rounded-xl px-4 py-1.5 text-left text-sm hover:bg-foreground/[0.03] pointer-coarse:min-h-11">
        {row.status === "idle" ? <IconCheck aria-hidden className="size-4 shrink-0 text-teal-700 dark:text-teal-300" /> : <span aria-hidden className={cn("size-2 shrink-0 rounded-full", DOT[row.status] ?? "bg-primary")} />}
        <span className="min-w-0 flex-1">
          <span className="block truncate">{row.meta.title}</span>
          {row.result && <span className="line-clamp-2 text-xs text-muted-foreground wrap-anywhere">{row.result}</span>}
        </span>
        <span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">{[home, row.status === "running" && statusDetail(row, now)].filter(Boolean).join(" · ")}</span>
      </button>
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
  // What was answered here stays for a while in words, so a slip of the finger is seen and can be put right in the thread.
  const [told, setTold] = useState<{ row: ThreadRow; words: string }[]>([]);
  const onDone = (row: ThreadRow, words: string) => setTold((before) => [...before.filter((other) => other.row.meta.id !== row.meta.id), { row, words }]);
  const settled = told.filter(({ row }) => !rows.some((known) => known.meta.id === row.meta.id && needsLook(known)));
  const sections = [
    ...SECTIONS.filter((section) => section.statuses.some((status) => status !== "idle" && statuses.includes(status)))
      .map(({ label, statuses }) => ({ label, rows: rows.filter(({ status }) => statuses.includes(status)) })),
    ...(statuses.includes("idle") ? [{ label: "Finished", rows: rows.filter((row) => unread(row)) }] : []),
  ].filter((section) => section.rows.length > 0);
  const now = useMinute(sections.some(({ rows }) => rows.some(({ status }) => status === "running" || status === "waiting")));
  const working = all.filter(({ status }) => status === "running").length;
  const beneath = [
    ...sections.slice(1).map((other) => `${other.rows.length} ${other.label === "Problems" && other.rows.length === 1 ? "problem" : other.label.toLowerCase()}`),
    ...(working && !statuses.includes("running") ? [`${working} running`] : []),
  ];
  if (!sections.length && !settled.length) return null;
  return (
    <div className={cn("mx-auto flex w-full max-w-3xl flex-col gap-5 px-5", className)}>
      {sections.map(({ label, rows }, index) => (
        <section key={label} aria-label={label}>
          <h2 className={cn("flex items-baseline justify-between gap-3 pb-2", label === "Waiting for you" ? "font-heading text-lg leading-tight font-semibold" : "text-sm font-medium text-muted-foreground")}>
            {label}
            {/* On a phone the rest is under the edge, so the top says that it is there. */}
            {index === 0 && beneath.length > 0 && <span className="font-sans text-xs font-normal text-muted-foreground sm:hidden">{beneath.join(" · ")}</span>}
          </h2>
          <ul className={cn("flex flex-col", needsLook(rows[0]!) ? "gap-2" : "rounded-xl border bg-background/70 py-0.5")}>
            {needsLook(rows[0]!) ? rows.map((row) => <Card key={row.meta.id} row={row} now={now} onDone={onDone} {...shared} />)
              : rows.slice(0, 5).map((row) => <Line key={row.meta.id} row={row} now={now} projects={shared.projects} onOpen={shared.onOpen} />)}
          </ul>
        </section>
      ))}
      {settled.length > 0 && (
        <ul role="status" className="flex flex-col gap-1 text-sm">
          {settled.map(({ row, words }) => (
            <li key={row.meta.id}>
              <button type="button" onClick={() => shared.onOpen(row.meta.id)} className="flex w-full items-center gap-2 rounded-lg px-4 py-1.5 text-left text-muted-foreground hover:bg-foreground/[0.03] hover:text-foreground pointer-coarse:min-h-10">
                <IconCheck className="size-4 shrink-0 text-primary" aria-hidden />
                <span className="min-w-0 truncate">{row.meta.title}</span>
                <span className="ml-auto max-w-[60%] shrink-0 truncate">{words}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
