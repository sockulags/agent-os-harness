import { useState, useEffect } from "react";
import type { ThreadView } from "../contracts/ThreadView";
import { plain } from "@/components/thread-status";
import { waitingCards } from "./waiting";
import { backgroundWork, goesOn } from "./runStatus";

/** 75 reads as 1:15, an hour and more as 1 h 2 min. */
export function elapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m}:${pad(s % 60)}`;
}

/** Spec 69: the running line: how long the turn has run and any background activity. */
export function Working({ startedAt, now, label = "Working" }: { startedAt: string | null; now?: string | null; label?: string }) {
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
      <span className="shrink-0">{label}</span>
      {!Number.isNaN(started) && <span aria-live="off" className="shrink-0 tabular-nums">· {elapsed((clock - started) / 1000)}</span>}
      {now && <span className="min-w-0 truncate text-xs" title={now}>· {plain(now)}</span>}
    </div>
  );
}

/** In place of the running line while the agent waits for an answer. */
export function GoesOn({ beside }: { beside: string }) {
  return <p className="truncate text-xs text-muted-foreground" aria-live="polite">{beside}</p>;
}

export function BackgroundWork({ view }: { view: ThreadView }) {
  const work = backgroundWork(view);
  // The agents go on with what the question does not stop.
  if (work && waitingCards(view).some(({ worker }) => !worker)) return <GoesOn beside={goesOn(view) ?? `${work.now} still running`} />;
  return work && <Working startedAt={null} label={work.label} now={work.now} />;
}
