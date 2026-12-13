import { useState } from "react";
import type { Api } from "@/api";
import type { QueueAction } from "@/contracts/QueueAction";
import type { QueueTask } from "@/contracts/QueueTask";
import type { QueueView } from "@/contracts/QueueView";
import { Button } from "@/components/ui/button";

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
    <fieldset disabled={busy} className="space-y-3 border-t pt-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <Button size="sm" variant="outline" onClick={() => void act({ kind: "show" })}>{view ? "Refresh queue" : "Work queue"}</Button>
        {view && <span className="font-medium capitalize">{view.state}</span>}
      </div>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {view && <>
        {view.message && <p>{view.message}</p>}
        <ol className="space-y-1">
          {view.jobs.map((job, i) => (
            <li key={i} className="break-words rounded-lg bg-muted/50 p-2">
              <strong>{i + 1} · {job.state} {job.worker}</strong> · {job.task.brief}
              {view.state !== "running" && job.state === "done" && job.task.role === "builder" && job.worker && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => job.worker && void act({ kind: "accept", token: view.token, worker: job.worker })}>
                    Apply changes from {job.worker}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => job.worker && void act({ kind: "decline", token: view.token, worker: job.worker })}>
                    Decline {job.worker}
                  </Button>
                </div>
              )}
              {job.error && <p className="text-destructive">{job.error}</p>}
            </li>
          ))}
        </ol>
        {view.state === "running" ? (
          <Button size="sm" variant="destructive" onClick={() => void act({ kind: "revoke", token: view.token })}>Revoke and stop</Button>
        ) : pending ? (
          <p>Apply or decline each finished builder before starting a new queue.</p>
        ) : (
          <form className="space-y-3" onSubmit={event => {
            event.preventDefault();
            void act({ kind: "start", token: view.token, tasks, minutes: Number(minutes), parallel: Number(parallel) });
          }}>
            <p className="text-muted-foreground">Each task runs once. Readers inspect files. Builders edit separate checkouts. Changes need manual acceptance. Restarting Harness ends the queue.</p>
            {tasks.map((task, i) => (
              <div key={i} className="space-y-2 rounded-xl border p-3">
                <label className="block font-medium">Task {i + 1}
                  <textarea required value={task.brief} className="mt-1 block w-full rounded-lg border p-2 font-normal" onChange={event => update(i, { brief: event.target.value })} />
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
            <div className="flex flex-wrap gap-4">
              <label>Minutes<input required type="number" min="1" value={minutes} onChange={event => setMinutes(event.target.value)} className="ml-2 w-20 rounded border p-1" /></label>
              <label>Parallel workers<input required type="number" min="1" max={view.maxParallel} value={parallel} onChange={event => setParallel(event.target.value)} className="ml-2 w-14 rounded border p-1" /></label>
            </div>
            <Button size="sm" type="submit" disabled={!minutes || tasks.some(job => !job.brief.trim())}>Approve and start</Button>
          </form>
        )}
      </>}
    </fieldset>
  );
}
