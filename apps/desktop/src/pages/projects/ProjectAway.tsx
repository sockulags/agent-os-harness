import { ReplyButton, useSwipe } from "./ProjectFeedback";
import { IconX } from "@tabler/icons-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import type { Api } from "@/api";
import type { ProjectAway as Away } from "@/contracts/ProjectAway";
import type { ThreadRow } from "@/contracts/ThreadRow";
import type { ThreadStatus } from "@/contracts/ThreadStatus";
import { RAISED } from "@/lib/glass";
import { cn } from "@/lib/utils";
import { read, write } from "../localDraft";
import { moment } from "../scheduleWords";

const GROUPS: { label: string; statuses: ThreadStatus[]; urgent?: boolean }[] = [
  { label: "Stopped on a problem", statuses: ["stuck", "blocked"], urgent: true },
  { label: "Done", statuses: ["idle", "done"] },
  { label: "Still working", statuses: ["running", "queued", "paused"] },
];

/** Every tap or key counts as being here, but one a minute is enough to tell the computer. */
const EACH = 60_000;

const saved = (key: string): Away | null => {
  try {
    return JSON.parse(read(key) || "null") as Away | null;
  } catch {
    return null;
  }
};

/** One summary when the user is back, instead of one message for each thread to read through.
 * What waits for an answer stands under it as a question, so it is not said here too. */
export function ProjectAway({ visit, project, rows, toldAt, onOpen, onNavigate, children }: { /** When the chat's agent last wrote. */ toldAt?: string; visit: NonNullable<Api["visitProject"]>; project: string; rows: ThreadRow[]; onOpen(thread: string): void; onNavigate(): void; children: ReactNode }) {
  const swipe = useSwipe();
  const key = `harness.project.${project}.away`;
  const [away, setAway] = useState(() => saved(key));
  // What stands below waits for the first answer, so the summary never pushes it.
  const [known, setKnown] = useState(false);
  const section = useRef<HTMLElement>(null);
  const fresh = useRef(false);
  useEffect(() => {
    let last = 0;
    let current = true;
    const here = () => {
      if (document.visibilityState === "hidden" || Date.now() - last < EACH) return;
      last = Date.now();
      visit(project).then((found) => {
        if (!found) return;
        // Kept until it is closed, so opening a thread and coming back does not lose it.
        write(key, JSON.stringify(found));
        if (!current) return;
        fresh.current = true;
        setAway(found);
      }, () => { last = 0; }).finally(() => { if (current) setKnown(true); });
    };
    here();
    // A click comes after the finger has left, so nothing moves under it.
    const events = ["click", "keydown"] as const;
    for (const event of events) window.addEventListener(event, here);
    document.addEventListener("visibilitychange", here);
    return () => {
      current = false;
      for (const event of events) window.removeEventListener(event, here);
      document.removeEventListener("visibilitychange", here);
    };
  }, [visit, project, key]);
  // The chat opens at its end, which would hide the start of a long summary.
  useEffect(() => {
    if (!known || !fresh.current || !section.current) return;
    fresh.current = false;
    onNavigate();
    section.current.scrollIntoView?.({ block: "start" });
  });
  if (!known) return null;
  if (!away) return children;
  // A question that was answered meanwhile has moved on, so the rows say where each stands now.
  const items = away.items.flatMap((item) => {
    const row = rows.find(({ meta }) => meta.id === item.thread);
    // What waited then is asked below, and what the user has answered since is not news. What is done and already told by the chat's agent is not news.
    const told = row && ["idle", "done"].includes(row.status) && toldAt && row.lastActivity < toldAt;
    return row && !told && item.status !== "waiting" && row.status !== "waiting" ? [{ ...item, title: row.meta.title, now: row.status, words: row.status === item.status ? item.words : null }] : [];
  });
  if (!items.length) return children;
  return <>
    {children}
    <section ref={section} aria-label="While you were away" className={cn("scroll-mt-4 max-w-3xl rounded-2xl px-4 pt-3 pb-4", RAISED)}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-heading text-sm font-semibold">While you were away <span className="font-sans text-xs font-normal text-muted-foreground">since {moment(away.since)}</span></h3>
        <button type="button" aria-label="Close the summary" className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/10 pointer-coarse:size-10"
          onClick={() => { write(key, ""); setAway(null); }}><IconX className="size-4" /></button>
      </div>
      {GROUPS.map(({ label, statuses, urgent }) => {
        const group = items.filter(({ now }) => statuses.includes(now));
        return group.length > 0 && (
          <div key={label} className="mt-2">
            <h4 className={cn("text-xs font-medium text-muted-foreground", urgent && "text-red-700 dark:text-red-300")}>{label}</h4>
            <ul>
              {group.map((item) => (
                <li key={item.thread} className="flex items-center gap-2" {...swipe(item.words || item.title, "", item.thread)}>
                  <button type="button" className="-mx-2 flex min-h-10 w-[calc(100%+1rem)] flex-col justify-center rounded-lg px-2 py-1 text-left hover:bg-foreground/[0.04]" onClick={() => onOpen(item.thread)}>
                    <span className="text-sm font-medium wrap-anywhere">{item.title}</span>
                    {item.words && <span className="line-clamp-2 text-xs text-muted-foreground wrap-anywhere">{item.words}</span>}
                  </button>
                  <ReplyButton text={item.words || item.title} at="" id={item.thread} />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  </>;
}
