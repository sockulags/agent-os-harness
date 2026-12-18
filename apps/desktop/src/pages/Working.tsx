import { useState, useEffect } from "react";
import type { ThreadView } from "../contracts/ThreadView";
import { backgroundCount } from "./runStatus";

/** 75 reads as 1:15, an hour and more as 1:02:05. */
export function elapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** Spec 69: the running line: how long the turn has run and the step it is on. */
export function Working({ startedAt, now }: { startedAt: string | null; now: string | null }) {
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  const started = startedAt ? new Date(startedAt).getTime() : NaN;
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground" aria-live="polite" aria-label="Working">
      <span className="relative flex size-2 shrink-0">
        <span className="absolute inline-flex size-full motion-safe:animate-pulse rounded-full bg-primary/40 ring-2 ring-primary/20" />
        <span className="relative inline-flex size-2 rounded-full bg-primary" />
      </span>
      <span className="shrink-0">Working</span>
      {!Number.isNaN(started) && <span aria-live="off" className="shrink-0 tabular-nums">· {elapsed((clock - started) / 1000)}</span>}
      {now && <span className="min-w-0 truncate font-mono text-xs" title={now}>· {now}</span>}
    </div>
  );
}

export function BackgroundWork({ view }: { view: ThreadView }) {
  const count = backgroundCount(view);
  if (!count) return null;
  return <Working startedAt={null} now={count === 1 ? "1 background agent" : `${count} background agents`} />;
}
