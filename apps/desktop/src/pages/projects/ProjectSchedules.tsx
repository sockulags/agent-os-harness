import { IconPlayerPlay, IconPlus, IconTrash } from "@tabler/icons-react";
import { useCallback, useEffect, useState } from "react";

import type { Api } from "@/api";
import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { ScheduledThread } from "@/contracts/ScheduledThread";
import { plain } from "@/lib/plain";
import { message } from "@/lib/utils";
import { ScheduleForm } from "../ScheduleForm";
import { dayNames, moment } from "../scheduleWords";
import { iconButton, rowButton, Part, useChange } from "./parts";

export type SchedulesApi = "automations" | "saveSchedule" | "enableSchedule" | "deleteSchedule" | "runSchedule" | "onAutomationsChanged";

/** The project's schedules, or null until they are known. */
export function useProjectSchedules(api: Pick<Api, SchedulesApi>, project: string) {
  const [rows, setRows] = useState<ScheduledThread[] | null>(api.automations ? null : []);
  const [failed, setFailed] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      const all = await api.automations?.();
      setRows(all?.schedules.filter(({ inProject }) => inProject === project) ?? []);
      setFailed(null);
    } catch (failure) {
      setRows((known) => known ?? []);
      setFailed(message(failure));
    }
  }, [api, project]);
  useEffect(() => void refresh(), [refresh]);
  useEffect(() => api.onAutomationsChanged?.(() => void refresh()), [api, refresh]);
  return { rows, failed, refresh };
}

interface Props {
  api: Pick<Api, SchedulesApi>;
  project: string;
  known: ReturnType<typeof useProjectSchedules>;
}

/** Messages that go to the project's chat at set times, as if the user wrote them. */
export function ProjectSchedules({ api, project, known }: Props) {
  const { failed, refresh } = known;
  const rows = known.rows ?? [];
  const [editing, setEditing] = useState<ScheduledThread | "new" | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const { busy, error, run } = useChange();
  const change = (work: Promise<void> | undefined) => {
    setConfirming(null);
    void run(work).then(refresh);
  };
  return (
    <Part title="Schedules" action={editing === null && api.saveSchedule && <button type="button" className={iconButton} aria-label="New schedule" title="New schedule" onClick={() => setEditing("new")}><IconPlus /></button>}>
      {editing !== null && (
        <div className="px-2.5">
          <ScheduleForm key={editing === "new" ? "new" : editing.id} schedule={editing === "new" ? null : editing} inProject={project}
            onCancel={() => setEditing(null)}
            onSave={async (draft) => {
              await api.saveSchedule?.(draft);
              setEditing(null);
              await refresh();
            }} />
        </div>
      )}
      {!rows.length && editing === null && <p className="px-2.5 text-xs text-muted-foreground">Writes to the chat at set times, such as a look at the open pull requests every morning.</p>}
      <ul className="flex flex-col" aria-label="Schedules">
        {rows.map((row) => {
          const title = row.message.split("\n")[0] ?? row.message;
          return (
            <li key={row.id} className="flex items-start gap-2 rounded-lg px-2.5 py-1 hover:bg-foreground/[0.035]">
              <input type="checkbox" checked={row.enabled} disabled={busy} aria-label={`Turn on ${title}`} className="mt-1 size-3.5 pointer-coarse:size-5 accent-teal-600 dark:accent-teal-400"
                onChange={(event) => change(api.enableSchedule?.(row.id, event.target.checked))} />
              <button type="button" className="min-h-8 min-w-0 flex-1 text-left" title="Edit schedule" onClick={() => setEditing(row)}>
                <span className="line-clamp-2 text-sm wrap-anywhere">{title}</span>
                <span className="block text-xs text-muted-foreground" title={row.nextAt ? `Next ${moment(row.nextAt)}` : undefined}>{dayNames(row.days)} {row.time}{row.waiting ? ` · Due now. ${row.waiting}` : row.nextAt ? "" : " · Off"}{row.byAgent && " · Made by the agent"}</span>
                {row.lastRun?.problem && <span className="block text-xs text-amber-800 wrap-anywhere dark:text-amber-300">{plain(row.lastRun.problem)}</span>}
              </button>
              {confirming === row.id
                ? <Button variant="destructive" size="xs" disabled={busy} aria-label={`Confirm deleting ${title}`} onClick={() => change(api.deleteSchedule?.(row.id))}>Delete</Button>
                : <>
                  <button type="button" disabled={busy} className={rowButton} aria-label={`Run ${title} now`} title="Run now" onClick={() => change(api.runSchedule?.(row.id))}><IconPlayerPlay /></button>
                  <button type="button" disabled={busy} className={rowButton} aria-label={`Delete ${title}`} title="Delete" onClick={() => setConfirming(row.id)}><IconTrash /></button>
                </>}
            </li>
          );
        })}
      </ul>
      {(error ?? failed) && <ErrorText className="px-2.5 text-xs">{error ?? failed}</ErrorText>}
    </Part>
  );
}
