import { useEffect, useState } from "react";

import type { ThreadRow } from "@/contracts/ThreadRow";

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

function duration(since: string | undefined, now: number): string | null {
  const minutes = since ? Math.floor((now - new Date(since).getTime()) / 60_000) : NaN;
  if (!(minutes >= 1)) return null;
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** A Harness tool reads as its name; anything else is already the agent's own words. */
const plain = (now: string) => now === "wait_workers" ? "Waits for workers" : (/^[a-z]+(_[a-z]+)+$/.test(now) ? now.replaceAll("_", " ") : now);

/** Where a thread stands, in plain words. Nothing for a thread that is simply finished. */
export function statusText(row: ThreadRow, now: number): string | null {
  switch (row.status) {
    case "running": {
      const doing = row.steps ? `${row.steps.done} of ${row.steps.total} steps` : row.now ? plain(row.now) : "Working";
      // The time goes first when the step is a long command, so it is not the part cut off.
      const time = duration(row.turnStartedAt, now);
      return time ? (row.steps || !row.now ? `${doing} · ${time}` : `${time} · ${doing}`) : doing;
    }
    case "waiting": return "Waits for your answer";
    case "blocked": return "Verification blocked";
    case "stuck": return "Stopped on a problem";
    case "queued": return "Waits for a free slot";
    case "paused": return "Paused";
    default: return null;
  }
}
