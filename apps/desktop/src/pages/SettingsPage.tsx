import { Appearance, NOTIFY } from "./Appearance";
import { PermissionsPage } from "./PermissionsPage";
import { UpdateNotes, WhatsNew } from "./WhatsNew";
import type { ReactNode } from "react";

import type { AgentOsSettings } from "../contracts/AgentOsSettings";
import type { LoggedChange } from "../contracts/LoggedChange";
import type { SettingField } from "../contracts/SettingField";
import type { SettingValue } from "../contracts/SettingValue";
import type { SettingsPage as SettingsData } from "../contracts/SettingsPage";
import { ErrorText, Page, Panel } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { LargeSpeechApi } from "@/dictation/large";
import { LargeSpeechInstall } from "@/dictation/LargeSpeechInstall";
import { SettingRow } from "./SettingRow";
import { GROUPS, place, type GroupId } from "./settingGroups";
import { settingLabel, shown } from "./settingText";

interface Props {
  onShortcuts?(): void;
  permissions?: boolean;
  preferences?: ReactNode;
  largeSpeech?: LargeSpeechApi;
  version: string | null;
  update: string | null;
  updateNotes?(): Promise<string | null>;
  updateCheck: "idle" | "checking" | "current";
  updateError: string | null;
  onCheck(): void;
  onRestart(): void;
  page: SettingsData | null;
  /** How to edit each key. A key without one is edited as text. */
  fields: SettingField[];
  error: string | null;
  onChange(key: string, value: string, reason: string): Promise<void>;
  onUndo(change: number): void;
}

/** Keys other sections own: the pickers live on Providers, the add-ons have their own page. */
const ELSEWHERE = ["pickers.", "agentOs.", "addons."];

// Do not display credentials or query strings from a configured Git remote.
function repositoryLabel(repo: string | null) {
  if (!repo) return "Git repository";
  try {
    const url = new URL(repo);
    if (url.host) return (url.host === "github.com" ? "" : url.host + "/") + url.pathname.replace(/^\//, "").replace(/\.git$/, "");
  } catch { /* local path or SSH shorthand */ }
  return repo.split("@").pop()?.split(/[?#]/)[0] || "Git repository";
}

function historyValue(key: string, value: string | null) {
  if (!value) return "unset";
  if (key === "agentOs.repo") return repositoryLabel(shown(value));
  if (key !== "agentOs") return shown(value);
  const source: AgentOsSettings = JSON.parse(value);
  return source.path || [repositoryLabel(source.repo), source.ref, source.folder].filter(Boolean).join(" · ");
}

function who(line: LoggedChange): string {
  return line.change.thread === null ? "you" : "a thread";
}

/** Spec 53 and 67: settings in groups by section, edited in place, and the history folded away. */
export function SettingsPage({ onShortcuts, permissions, preferences, largeSpeech, version, update, updateNotes, updateCheck, updateError, onCheck, onRestart, page, fields, error, onChange, onUndo }: Props) {
  if (!page) {
    return error ? (
      <Page>
        <ErrorText>{error}</ErrorText>
      </Page>
    ) : null;
  }
  const change = (key: string, value: string) => onChange(key, value, "Changed in settings");
  const rows = (settings: SettingValue[]) => (
    <ul className="flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.05]">
      {settings.map((setting) => (
        <SettingRow key={setting.key} setting={setting} control={fields.find((field) => field.key === setting.key)?.control} onChange={change} />
      ))}
    </ul>
  );
  // Locked keys cannot be changed here, so they are left out rather than shown greyed.
  const notify = page.values.find((setting) => setting.key === NOTIFY && !setting.locked);
  const shownValues = page.values.filter((setting) => !setting.locked && setting.key !== NOTIFY && !ELSEWHERE.some((prefix) => setting.key.startsWith(prefix)));
  const dictates = page.values.some(({ key, value }) => key === "dictation.enabled" && value === "true");
  const wantsLarge = page.values.some(({ key, value }) => key === "dictation.swedish" && value === '"kbWhisperLarge"');
  const inGroup = (id: GroupId) => shownValues.filter(({ key }) => dictates || key !== "dictation.language").map((setting) => ({ setting, at: place(setting.key) }))
    // A key nobody has sorted yet stays in sight.
    .filter(({ setting, at }) => id === "technical" ? !at || (at.id === id && setting.inFile) : at?.id === id)
    .sort((a, b) => (a.at?.at ?? 0) - (b.at?.at ?? 0))
    .map(({ setting }) => setting);
  const group = (id: GroupId, note?: string, more?: ReactNode) => {
    const settings = inGroup(id);
    const { title } = GROUPS[id];
    return settings.length > 0 && (
      <section key={id} aria-label={title}>
        <Panel className="@container gap-1">
          <h3 className="font-heading text-base font-semibold">{title}</h3>
          {note && <p className="max-w-prose text-xs text-muted-foreground">{note}</p>}
          {rows(settings)}
          {more}
        </Panel>
      </section>
    );
  };
  if (permissions) return <PermissionsPage rows={page.commandPermissions} error={error} onChange={onChange}
    own={group("rules", "More commands to ask about or refuse. Removing a ready-made rule can make Squad stop asking.")} />;
  return (
    <Page title="General">
      <Appearance onShortcuts={onShortcuts} notify={notify} onChange={change} />
      {preferences}
      {group("dictation", undefined, wantsLarge && largeSpeech && <LargeSpeechInstall large={largeSpeech} />)}
      <section aria-label="Squad updates">
        <Panel className="gap-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-heading text-base font-semibold">
              Squad <span className="ml-1 text-sm font-normal text-muted-foreground">{version}</span>
            </h3>
            {update ? (
              <Button size="sm" onClick={onRestart}>Restart to update</Button>
            ) : (
              <Button size="sm" variant="outline" disabled={updateCheck === "checking"} onClick={onCheck}>
                {updateCheck === "checking" ? "Checking…" : "Check for updates"}
              </Button>
            )}
          </div>
          <div role="status" className="text-sm text-muted-foreground empty:hidden">
            {update ? `Squad ${update} is ready to install.` : updateCheck === "current" ? "Squad is up to date." : null}
          </div>
          {updateError && <ErrorText>{updateError}</ErrorText>}
          {update && updateNotes && <UpdateNotes key={update} version={update} load={updateNotes} />}
          <WhatsNew version={version} />
        </Panel>
      </section>
      {error && <ErrorText>{error}</ErrorText>}
      <details>
        <summary className="w-fit cursor-pointer rounded-lg px-1 py-1 text-sm font-medium select-none">Advanced</summary>
        <div className="mt-3 flex flex-col gap-4">
          {(["threads", "work", "tools", "window"] as const).map((id) => group(id))}
          {group("technical", "Squad chooses these by itself. These are the ones you have changed. Restore the default if you no longer need yours.")}
          {page.log.length > 0 && (
            <Panel className="@container">
              <details>
                <summary className="cursor-pointer text-sm font-medium select-none">History ({page.log.length})</summary>
                <ul className="mt-3 flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.05]" aria-label="Settings log">
                  {page.log.map((line) => (
                    <li key={line.change.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2 text-sm @min-[36rem]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
                      <span className="font-medium" title={line.change.key}>
                        {settingLabel(line.change.key) || line.change.key}
                      </span>
                      <span className="font-mono text-xs">
                        {historyValue(line.change.key, line.change.before)} → {historyValue(line.change.key, line.change.after)}
                      </span>
                      <span className="col-span-full text-xs text-muted-foreground" title={line.change.reason}>
                        {who(line)} · {line.change.reason}
                      </span>
                      <span className="col-start-2 row-start-1 @min-[36rem]:col-start-3">
                        {line.canUndo ? (
                          <Button variant="ghost" size="xs" aria-label={`Undo change ${line.change.id}`} onClick={() => onUndo(line.change.id)}>
                            Undo
                          </Button>
                        ) : line.undoneBy !== null ? (
                          <span className="text-xs text-muted-foreground">Undone</span>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            </Panel>
          )}
        </div>
      </details>
    </Page>
  );
}
