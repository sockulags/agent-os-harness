import { Switch } from "@/components/ui/switch";
import { plain } from "@/lib/plain";
import { useCallback, useEffect, useState } from "react";

import { IconAlertTriangle } from "@tabler/icons-react";

import type { Api } from "@/api";
import { ErrorText, Page, Panel } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { Automations } from "@/contracts/Automations";
import type { MainAgentChoice } from "@/contracts/MainAgentChoice";
import type { ScheduledThread } from "@/contracts/ScheduledThread";
import { message, providerName } from "@/lib/utils";
import { ScheduleForm } from "./ScheduleForm";
import { dayNames, folderName, moment, spokenDates } from "./scheduleWords";
import { TRUST_LABEL } from "./trust";

interface Props {
  api: Pick<Api, "mainAgents" | "listProjects" | "saveSchedule" | "enableSchedule" | "deleteSchedule" | "runSchedule" | "unwatchPull" | "onAutomationsChanged">;
  load: NonNullable<Api["automations"]>;
  choices: MainAgentChoice[];
  /** Project folders of earlier threads, newest first. */
  recentFolders: string[];
  onOpenThread(id: string): void;
}

/** Threads that start on a schedule, and pull requests that wake one. */
export function AutomationsPage({ api, load, choices, recentFolders, onOpenThread }: Props) {
  const [all, setAll] = useState<Automations | null>(null);
  /** Project names by id. */
  const [projects, setProjects] = useState<ReadonlyMap<string, string>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The schedule in the form: an existing one, or "new". */
  const [editing, setEditing] = useState<ScheduledThread | "new" | null>(null);
  const refresh = useCallback(async () => {
    try {
      const [automations, list] = await Promise.all([load(), api.listProjects?.()]);
      setProjects(new Map(list?.projects.map(({ id, name }) => [id, name])));
      setAll(automations);
    } catch (failure) {
      setError(message(failure));
    }
  }, [api, load]);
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
    await refresh();
    setBusy(false);
  };

  return (
    <Page title="Automation" description="Runs also with the window closed, as long as the computer is awake and Harness is on.">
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
                onDelete={editing === "new" ? undefined : async () => {
                  await api.deleteSchedule?.(editing.id);
                  setEditing(null);
                  await refresh();
                }}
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
                    <div className="min-w-0 flex-1 basis-40">
                      <button type="button" disabled={busy} title={row.message} onClick={() => setEditing(row)}
                        className="line-clamp-2 text-left font-medium wrap-anywhere underline-offset-2 hover:underline">{title}</button>
                      <p className="text-xs text-muted-foreground wrap-anywhere" title={[row.project, row.nextAt && `Next ${moment(row.nextAt)}`].filter(Boolean).join(" · ")}>
                        {dayNames(row.days)} {row.time}
                        {" · "}{row.inProject ? projects.get(row.inProject) ?? "Project chat" : <span title={`${providerName(row.provider)} · ${TRUST_LABEL[row.choice.trust]}`}>{row.project ? folderName(row.project) : "No folder"}</span>}
                        {!row.enabled && !row.waiting && " · Off"}
                        {row.waiting && ` · Due now. ${row.waiting}`}
                        {last?.thread && <>
                          <span className="max-sm:hidden">{" · "}</span><br className="sm:hidden" />
                          <button type="button" className="tap underline underline-offset-2 hover:text-foreground" onClick={() => last.thread && onOpenThread(last.thread)}>
                            Last run {moment(last.at)}
                          </button>
                        </>}
                      </p>
                      {last?.problem && <p className="mt-0.5 flex items-start gap-1.5 text-foreground" title={moment(last.at)}><IconAlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden /><span className="min-w-0 wrap-anywhere">{spokenDates(plain(last.problem))}</span></p>}
                    </div>
                    <div className="flex gap-2 max-sm:basis-full items-center">
                      <Button variant={last?.problem ? "default" : "outline"} size="xs" disabled={busy} aria-label={`Run now: ${title}`} onClick={() => void run(api.runSchedule?.(row.id))}>Run now</Button>
                      <Button variant="outline" size="xs" disabled={busy} aria-label={`Edit ${title}`} onClick={() => setEditing(row)}>Edit</Button>
                      <Switch checked={row.enabled} disabled={busy} className="max-sm:ml-auto" aria-label={`Turn on ${title}`}
                        onChange={(on) => void run(api.enableSchedule?.(row.id, on))} />
                    </div>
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
                      <button type="button" aria-label={`${row.title}, open the thread for ${name}`} title={row.title} onClick={() => onOpenThread(row.thread)}
                        className="line-clamp-2 text-left font-medium wrap-anywhere underline-offset-2 hover:underline">{row.title}</button>
                      <p className="text-xs text-muted-foreground wrap-anywhere">
                        {name} · {row.lastWake ? `Woke the thread ${moment(row.lastWake)}` : "Nothing new yet"}
                      </p>
                      {row.whenChecksPass && <p className="text-xs text-muted-foreground wrap-anywhere">When all checks pass: {row.whenChecksPass}</p>}
                      {row.problem && <p className="text-xs wrap-anywhere text-foreground">{plain(row.problem)}</p>}
                    </div>
                    <Button variant="outline" size="xs" disabled={busy} aria-label={`Stop watching ${name}`} onClick={() => void run(api.unwatchPull?.(row.repository, row.number))}>Stop watching</Button>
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
