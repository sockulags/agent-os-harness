import { useCallback, useEffect, useRef, useState } from "react";
import { IconRefresh } from "@tabler/icons-react";
import { ErrorText, Panel } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { CrabQueue } from "../contracts/CrabQueue";
import type { CrabPhase } from "../contracts/CrabPhase";

interface Props {
  load: () => Promise<CrabQueue | null>;
  cancel?: (id: string) => Promise<void>;
}

const phase: Record<CrabPhase, string> = { running: "Running", waiting: "Queued", stale: "Interrupted" };

// Thread labels are display metadata. Cancellation always uses the full job ID.
function identity(label: string | null) {
  const match = /^(harness-(?:agent|check)\/[a-zA-Z0-9._-]+)@(t\d{14}-[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{1,16})?)$/.exec(label ?? "");
  return { name: match?.[1] ?? (label || "Local job"), thread: match?.[2] };
}

// Open once and refresh on demand. Agent sampling must not keep launching a CLI.
export function CrabJobs({ load, cancel }: Props) {
  const [queue, setQueue] = useState<CrabQueue | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [pending, setPending] = useState<string[]>([]);
  const request = useRef(0);
  const update = useCallback(async (id?: string) => {
    const current = ++request.current;
    setError(null);
    setBusy(true);
    setConfirm(null);
    try {
      if (id && cancel) {
        await cancel(id);
        if (request.current !== current) return;
        setPending((ids) => [...ids, id]);
      }
      const result = await load();
      if (request.current === current) {
        setQueue(result);
        setPending((ids) => ids.filter((key) => result?.jobs.some((job) => job.id === key)));
      }
    } catch (reason) {
      if (request.current === current) {
        setQueue(null);
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      if (request.current === current) setBusy(false);
    }
  }, [load, cancel]);

  useEffect(() => {
    void update();
    return () => { request.current++; };
  }, [update]);

  if (!queue && !error) return null;
  const jobs = (queue?.jobs ?? []).map(job => ({ job, ...identity(job.label) }));
  const threads = Array.from(new Set(jobs.flatMap(row => row.thread ? [row.thread] : []))).sort();
  const active = threads.includes(filter) ? filter : "";
  const running = queue?.jobs.filter((job) => job.state === "running").length ?? 0;
  const waiting = queue?.jobs.filter((job) => job.state === "waiting").length ?? 0;
  return (
    <Panel className="@container gap-2" role="region" aria-label="CrabOS" aria-busy={busy}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-heading text-sm font-semibold">CrabOS</h3>
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => void update()}>
          <IconRefresh aria-hidden /> Refresh
        </Button>
      </div>
      {error && <ErrorText>{error}</ErrorText>}
      {queue && <p className="text-xs text-muted-foreground" aria-live="polite">
        {running} running · {waiting} queued · {queue.limit} slots across this account
      </p>}
      {threads.length > 0 && (
        <label className="flex flex-wrap items-center gap-2 text-sm">
          Thread
          <select className="max-w-full rounded border bg-background p-1 text-xs"
            value={active} onChange={event => { setConfirm(null); setFilter(event.target.value); }}>
            <option value="">All jobs</option>
            {threads.map(id => <option key={id} value={id}>{id}</option>)}
          </select>
        </label>
      )}
      {queue && queue.jobs.length > 0 && (
        <ul className="flex flex-col divide-y border-t">
          {jobs.filter(row => !active || row.thread === active).map(({ job, name, thread }) => {
            const stopping = pending.includes(job.id) && job.state !== "stale";
            return (
              <li key={job.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <div className="min-w-0 flex-1 basis-32">
                  <div className="break-all font-medium">{name}</div>
                  {thread && <div className="break-all text-xs">Thread {thread}</div>}
                  <span className="text-xs text-muted-foreground">
                    {job.id.slice(0, 8)} · PID {job.pid}{job.postgres && " · PostgreSQL"}
                  </span>
                  {job.usage && (
                    <div className="text-xs tabular-nums text-muted-foreground">
                      {job.usage.processes} processes · {job.usage.peak_mib} MiB peak · {(job.usage.cpu_ms / 1000).toFixed(2)} s CPU
                    </div>
                  )}
                </div>
                <span className="text-xs text-muted-foreground">{stopping ? "Stop requested" : phase[job.state]}</span>
                {cancel && job.state !== "stale" && !stopping && (confirm === job.id ? (
                  <span className="flex gap-1">
                    <Button variant="ghost" size="xs" onClick={() => setConfirm(null)}>Keep</Button>
                    <Button variant="destructive" size="xs" disabled={busy} onClick={() => void update(job.id)}>
                      Confirm stop
                    </Button>
                  </span>
                ) : (
                  <Button variant="ghost" size="xs" aria-label={`Stop ${name} ${job.id.slice(0, 8)}${thread ? " in " + thread : ""}`} disabled={busy}
                    onClick={() => setConfirm(job.id)}>Stop</Button>
                ))}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
