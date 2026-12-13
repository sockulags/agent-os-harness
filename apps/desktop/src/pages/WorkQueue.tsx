import { useState } from "react";
import type { Api } from "@/api";
import type { QueueAction } from "@/contracts/QueueAction";
import type { QueueTask } from "@/contracts/QueueTask";
import type { QueueView } from "@/contracts/QueueView";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

function blank(): QueueTask {
  return { brief: "", role: "reader", after: null };
}

export function WorkQueue({ id, load }: { id: string; load: NonNullable<Api["workQueue"]> }) {
  const [view, setView] = useState<QueueView>();
  const [tasks, setTasks] = useState([blank()]);
  const [minutes, setMinutes] = useState("");
  const [parallel, setParallel] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function act(action: QueueAction) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      setView(await load(id, action));
      if (action.kind === "start") setTasks([blank()]);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }

  const pending = view?.jobs.some(job => job.state === "done" && job.task.role === "builder");
  const update = (index: number, patch: Partial<QueueTask>) =>
    setTasks(items => items.map((item, i) => index === i ? { ...item, ...patch } : item));

  return (
    <fieldset disabled={busy} aria-busy={busy} className="min-w-0 space-y-3 border-t pt-3 text-[13px] leading-5 wrap-anywhere">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="sm" variant="outline" onClick={() => void act({ kind: "show" })}>{view ? "Refresh queue" : "Work queue"}</Button>
        {view && <span className={cn(
          "rounded-md bg-muted px-2 py-0.5 text-xs font-medium capitalize",
          view.state === "running" && "bg-teal-500/10 text-teal-800 dark:text-teal-200",
          view.state === "blocked" && "bg-amber-500/15 text-amber-900 dark:text-amber-200",
        )}>{view.state}</span>}
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-red-800 dark:text-red-200">{error}</p>}
      {view && <>
        {view.message && <p>{view.message}</p>}
        <ol className="space-y-2">
          {view.jobs.map((job, i) => (
            <li key={i} className="space-y-1 rounded-xl border p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                <span className="font-medium">Task {i + 1} · {job.task.role}</span>
                <span className={cn(
                  "text-xs font-medium text-muted-foreground capitalize",
                  job.state === "failed" && "text-red-800 dark:text-red-200",
                  job.state === "blocked" && "text-amber-800 dark:text-amber-200",
                  job.state === "running" && "text-teal-800 dark:text-teal-200",
                )}>{job.state} {job.worker}</span>
              </div>
              <p>{job.task.brief}</p>
              {job.error && <p className="text-red-800 dark:text-red-200">{job.error}</p>}
              {view.state !== "running" && job.state === "done" && job.task.role === "builder" && job.worker && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" className="h-auto max-w-full py-1.5 whitespace-normal" onClick={() => job.worker && void act({ kind: "accept", token: view.token, worker: job.worker })}>
                    Apply changes from {job.worker}
                  </Button>
                  <Button size="sm" variant="ghost" className="h-auto max-w-full py-1.5 whitespace-normal" onClick={() => job.worker && void act({ kind: "decline", token: view.token, worker: job.worker })}>
                    Decline {job.worker}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ol>
        {view.state === "running" ? (
          <Button size="sm" variant="destructive" onClick={() => void act({ kind: "revoke", token: view.token })}>Revoke and stop</Button>
        ) : pending ? (
          <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-amber-900 dark:text-amber-200">Apply or decline each finished builder before starting a new queue.</p>
        ) : (
          <form className="space-y-3" onSubmit={event => {
            event.preventDefault();
            void act({ kind: "start", token: view.token, tasks, minutes: Number(minutes), parallel: Number(parallel) });
          }}>
            <p className="text-muted-foreground">Readers inspect files. Builders edit separate checkouts. You decide which changes to apply.</p>
            {tasks.map((task, i) => (
              <div key={i} className="space-y-2 rounded-xl border p-3">
                <label className="block font-medium">Task {i + 1}
                  <textarea required value={task.brief} className="mt-1 block min-h-18 w-full rounded-lg border bg-background/70 p-2 text-sm font-normal" onChange={event => update(i, { brief: event.target.value })} />
                </label>
                <div className="flex flex-wrap gap-2">
                  <select aria-label={"Role for task " + (i + 1)} value={task.role} onChange={event => update(i, { role: event.target.value === "builder" ? "builder" : "reader" })} className="rounded border bg-background p-1">
                    <option value="reader">Reader</option><option value="builder">Builder</option>
                  </select>
                  {i > 0 && <select aria-label={"Dependency for task " + (i + 1)} value={task.after ?? ""} onChange={event => update(i, { after: event.target.value === "" ? null : Number(event.target.value) })} className="rounded border bg-background p-1">
                    <option value="">Independent</option>
                    {tasks.slice(0, i).map((_, j) => <option key={j} value={j}>After task {j + 1}</option>)}
                  </select>}
                  {i > 0 && i === tasks.length - 1 && <Button type="button" size="xs" variant="ghost" onClick={() => setTasks(tasks.slice(0, -1))}>Remove task</Button>}
                </div>
              </div>
            ))}
            <Button type="button" size="xs" variant="outline" onClick={() => setTasks([...tasks, blank()])}>Add task</Button>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col justify-between gap-1">Minutes<input required type="number" min="1" value={minutes} onChange={event => setMinutes(event.target.value)} className="min-w-0 rounded-lg border bg-background/70 px-2 py-1 tabular-nums" /></label>
              <label className="flex flex-col justify-between gap-1">Parallel workers<input required type="number" min="1" max={view.maxParallel} value={parallel} onChange={event => setParallel(event.target.value)} className="min-w-0 rounded-lg border bg-background/70 px-2 py-1 tabular-nums" /></label>
            </div>
            <p className="text-muted-foreground">Each task runs once. Restarting Harness ends the queue.</p>
            <Button size="sm" type="submit" disabled={!minutes || tasks.some(job => !job.brief.trim())}>Approve and start</Button>
          </form>
        )}
      </>}
    </fieldset>
  );
}
