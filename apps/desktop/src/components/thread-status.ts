import { useEffect, useState } from "react";

import type { ThreadRow } from "@/contracts/ThreadRow";
import { openDecisions } from "@/lib/later";
import { cardTitle } from "@/pages/waiting";
import { plain as plainError } from "@/lib/plain";

/** The current time, moving twice a minute while something counts minutes. */
export function useMinute(active: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

/** Whole minutes and hours, once there is one. */
export function duration(since: string | undefined, now: number): string | null {
  const minutes = since ? Math.floor((now - new Date(since).getTime()) / 60_000) : NaN;
  if (!(minutes >= 1)) return null;
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** A Harness tool reads as its name; anything else is already the agent's own words. */
export const plain = (now: string) => now === "wait_workers" ? "Waits for workers" : (/^[a-z]+(_[a-z]+)+$/.test(now) ? now.replaceAll("_", " ") : now);

/** What the user needs to know about where a thread stands. Its section and mark already say which state it is in, so null means there is no more to say. */
export function statusDetail(row: ThreadRow, now: number): string | null {
  switch (row.status) {
    case "running": {
      // What it runs right now changes every few seconds, so that is in the row's tooltip.
      const time = duration(row.turnStartedAt, now);
      return [row.steps && `${row.steps.done} of ${row.steps.total} steps`, time].filter(Boolean).join(" · ") || (row.now ? plain(row.now) : null);
    }
    case "waiting": {
      // All put off, the first still says what it is about.
      const card = openDecisions(row)[0] ?? row.decisions?.[0];
      return card ? cardTitle({ ...card, steps: card.steps ?? [] }) : null;
    }
    case "blocked": return "Checks not finished";
    case "stuck": return row.problem ? plainError(row.problem) : null;
    case "queued": return "Waits to be sent";
    default: return null;
  }
}

/** The same with the state in words, where neither a section nor a mark says it. */
export function statusText(row: ThreadRow, now: number): string | null {
  const detail = statusDetail(row, now);
  if (detail) return detail;
  switch (row.status) {
    case "running": return "Working";
    case "waiting": return "Waits for your answer";
    case "stuck": return "Stopped on a problem";
    case "paused": return "Paused";
    default: return null;
  }
}
