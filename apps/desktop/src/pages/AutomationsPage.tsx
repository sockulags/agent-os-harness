import { plain } from "@/lib/plain";
import { IconPlayerPlay, IconTrash } from "@tabler/icons-react";
import { useCallback, useEffect, useState } from "react";

import type { Api } from "@/api";
import { ErrorText, Page, Panel } from "@/components/page";
import { Button } from "@/components/ui/button";
import { iconButton } from "./projects/parts";
import type { Automations } from "@/contracts/Automations";
import type { MainAgentChoice } from "@/contracts/MainAgentChoice";
import type { ScheduledThread } from "@/contracts/ScheduledThread";
import { message, providerName } from "@/lib/utils";
import { ScheduleForm } from "./ScheduleForm";
import { dayNames, folderName, moment } from "./scheduleWords";
import { TRUST_LABEL } from "./trust";

interface Props {
  api: Pick<Api, "mainAgents" | "saveSchedule" | "enableSchedule" | "deleteSchedule" | "runSchedule" | "unwatchPull" | "onAutomationsChanged">;
  load: NonNullable<Api["automations"]>;
  choices: MainAgentChoice[];
  /** Project folders of earlier threads, newest first. */
  recentFolders: string[];
  onOpenThread(id: string): void;
}

/** Threads that start on a schedule, and pull requests that wake one. */
export function AutomationsPage({ api, load, choices, recentFolders, onOpenThread }: Props) {
  const [all, setAll] = useState<Automations | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The schedule in the form: an existing one, or "new". */
  const [editing, setEditing] = useState<ScheduledThread | "new" | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const refresh = useCallback(() => load().then(setAll, (failure: unknown) => setError(message(failure))), [load]);
  useEffect(() => void refresh(), [refresh]);
  useEffect(() => api.onAutomationsChanged?.(() => void refresh()), [api, refresh]);

  const run = async (work: Promise<void> | undefined) => {
    setBusy(true);
    setError(null);
    try {
      await work;
    } catch (failure) {
      setError(message(failure));
    }
    setConfirming(null);
    await refresh();
    setBusy(false);
  };

  return (
    <Page title="Automation" description="Runs while the computer is awake, also with the window closed.">
      {error && <ErrorText>{error}</ErrorText>}
      {all && (
        <>
          <Panel className="@container gap-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-heading text-base font-semibold">Scheduled threads</h3>
              {editing === null && <Button size="sm" variant="outline" onClick={() => setEditing("new")}>New schedule</Button>}
            </div>
            {editing !== null && (
              <ScheduleForm key={editing === "new" ? "new" : editing.id} schedule={editing === "new" ? null : editing} inProject={editing === "new" ? null : editing.inProject}
                choices={choices} projectChoices={api.mainAgents} recentFolders={recentFolders}
                onCancel={() => setEditing(null)}
                onSave={async (draft) => {
                  await api.saveSchedule?.(draft);
                  setEditing(null);
                  await refresh();
                }} />
            )}
            {all.schedules.length === 0 && editing === null && <p className="text-sm text-muted-foreground">No schedules yet.</p>}
            <ul className="flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.05]" aria-label="Scheduled threads">
              {all.schedules.map((row) => {
                const title = row.message.split("\n")[0] ?? row.message;
                const last = row.lastRun;
                return (
                  <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                    <input type="checkbox" checked={row.enabled} disabled={busy} aria-label={`Turn on ${title}`}
                      className="size-3.5 pointer-coarse:size-5 accent-teal-600 dark:accent-teal-400"
                      onChange={(event) => void run(api.enableSchedule?.(row.id, event.target.checked))} />
                    <div className="min-w-0 flex-1 basis-40">
                      <button type="button" disabled={busy} aria-label={`Edit ${title}`} title={row.message} onClick={() => setEditing(row)}
                        className="line-clamp-2 text-left font-medium wrap-anywhere underline-offset-2 hover:underline">{title}</button>
                      <p className="text-xs text-muted-foreground wrap-anywhere" title={row.project ?? undefined}>
                        <span title={row.nextAt ? `Next ${moment(row.nextAt)}` : undefined}>{dayNames(row.days)} {row.time}</span>
                        {" · "}{row.inProject ? "Project chat" : <span title={`${providerName(row.provider)} · ${TRUST_LABEL[row.choice.trust]}`}>{row.project ? folderName(row.project) : "No folder"}</span>}
                        {row.waiting ? ` · Due now. ${row.waiting}` : !row.nextAt && " · Off"}
                        {last?.thread && <>
                          {" · "}
                          <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => last.thread && onOpenThread(last.thread)}>
                            Last run {moment(last.at)}
                          </button>
                        </>}
                      </p>
                      {last?.problem && <p className="text-xs text-amber-800 wrap-anywhere dark:text-amber-300" title={moment(last.at)}>{plain(last.problem)}</p>}
                    </div>
                    {confirming === row.id ? (
                      <>
                        <Button variant="destructive" size="xs" disabled={busy} aria-label={`Confirm deleting ${title}`} onClick={() => void run(api.deleteSchedule?.(row.id))}>Delete schedule</Button>
                        <Button variant="ghost" size="xs" disabled={busy} onClick={() => setConfirming(null)}>Cancel</Button>
                      </>
                    ) : (
                      <div className="flex">
                        <button type="button" disabled={busy} className={iconButton} aria-label={`Run ${title} now`} title="Run now" onClick={() => void run(api.runSchedule?.(row.id))}><IconPlayerPlay /></button>
                        <button type="button" disabled={busy} className={iconButton} aria-label={`Delete ${title}`} title="Delete" onClick={() => setConfirming(row.id)}><IconTrash /></button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </Panel>
          <Panel className="gap-2">
            <h3 className="font-heading text-base font-semibold">Watched pull requests</h3>
            {all.watches.length === 0 && <p className="text-sm text-muted-foreground">None. Turn it on for a pull request in a thread’s menu, and failed checks and new comments wake the thread.</p>}
            <ul className="flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.05]" aria-label="Watched pull requests">
              {all.watches.map((row) => {
                const name = `${row.repository}#${row.number}`;
                return (
                  <li key={name} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                    <div className="min-w-0 flex-1 basis-40">
                      <button type="button" aria-label={`Open the thread for ${name}`} title={row.title} onClick={() => onOpenThread(row.thread)}
                        className="line-clamp-2 text-left font-medium wrap-anywhere underline-offset-2 hover:underline">{row.title}</button>
                      <p className="text-xs text-muted-foreground wrap-anywhere">
                        {name} · {row.lastWake ? `Woke the thread ${moment(row.lastWake)}` : "Nothing new yet"}
                      </p>
                      {row.whenChecksPass && <p className="text-xs text-muted-foreground wrap-anywhere">When all checks pass: {row.whenChecksPass}</p>}
                      {row.problem && <p className="text-xs text-amber-800 wrap-anywhere dark:text-amber-300">{plain(row.problem)}</p>}
                    </div>
                    <Button variant="ghost" size="xs" disabled={busy} aria-label={`Stop watching ${name}`} onClick={() => void run(api.unwatchPull?.(row.repository, row.number))}>Stop watching</Button>
                  </li>
                );
              })}
            </ul>
          </Panel>
        </>
      )}
    </Page>
  );
}
