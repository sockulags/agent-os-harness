import { Appearance, NOTIFY } from "./Appearance";
import { PermissionsPage } from "./PermissionsPage";
import { WhatsNew } from "./WhatsNew";
import { type ReactNode, useState } from "react";

import type { AgentOsSettings } from "../contracts/AgentOsSettings";
import type { LoggedChange } from "../contracts/LoggedChange";
import type { SettingValue } from "../contracts/SettingValue";
import type { SettingsPage as SettingsData } from "../contracts/SettingsPage";
import { ErrorText, Page, Panel } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { settingWords } from "@/lib/utils";

interface Props {
  permissions?: boolean;
  preferences?: ReactNode;
  version: string | null;
  update: string | null;
  updateCheck: "idle" | "checking" | "current";
  updateError: string | null;
  onCheck(): void;
  onRestart(): void;
  page: SettingsData | null;
  error: string | null;
  onChange(key: string, value: string, reason: string): Promise<void>;
  onUndo(change: number): void;
}

/** Keys other sections own: the pickers live on Providers, the content source has its own group. */
const ELSEWHERE = ["pickers.", "agentOs."];

function label(key: string): string {
  if (key === "agentOs") return "Agent OS source";
  const parts = key.split(".");
  return (parts.length > 1 ? parts.slice(1) : parts).map(settingWords).join(" · ");
}

/** `"a"` reads as a, and a missing value as unset. */
function shown(json: string | null): string {
  if (json === null) return "unset";
  return json.startsWith('"') ? (JSON.parse(json) as string) : json;
}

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

/** One setting: its value, and an inline edit that saves on Enter. */
function Setting({ setting, onChange }: { setting: SettingValue; onChange(key: string, value: string): Promise<void> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const save = () => {
    if (draft === null) return;
    if (setting.key === "threads.maxParallel" || setting.key === "workers.maxParallel") {
      if (/^\s*0\s*$/.test(draft)) {
        setProblem("Choose at least one slot.");
        return;
      }
    }
    setProblem(null);
    // A refused change keeps what Lucas typed, with the reason under it.
    onChange(setting.key, draft).then(
      () => setDraft(null),
      (failure: unknown) => setProblem(failure instanceof Error ? failure.message : String(failure)),
    );
  };
  return (
    <li className="flex flex-col gap-1 py-2" aria-label={setting.key}>
      <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="min-w-0 flex-1 @max-[24rem]:basis-full" title={setting.key}>
          {label(setting.key)}
        </span>
        {draft === null ? (
          <>
            <span className={`min-w-0 max-w-[65%] font-mono text-xs @max-[24rem]:mr-auto ${setting.inFile ? "" : "text-muted-foreground"}`} title={setting.inFile ? undefined : "Default"}>
              {shown(setting.value)}
            </span>
            <Button
              variant="ghost"
              size="xs"
              aria-label={`Edit ${setting.key}`}
              onClick={() => setDraft(setting.value.startsWith('"') ? shown(setting.value) : setting.value)}
            >
              Edit
            </Button>
          </>
        ) : (
          <form
            className="flex min-w-0 items-center gap-1.5 @max-[24rem]:w-full"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <Input
              autoFocus
              aria-label={`Value of ${setting.key}`}
              className="h-8 min-w-0 font-mono text-xs @min-[24rem]:w-52"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  setDraft(null);
                  setProblem(null);
                }
              }}
            />
            <Button type="submit" size="xs">
              Save
            </Button>
          </form>
        )}
      </div>
      {setting.key === "threads.maxParallel" && (
        <p className="text-xs text-muted-foreground">Active threads, including background work. Saving rechecks the queue immediately. A busy checkout still has to be released.</p>
      )}
      {setting.key === "workers.maxParallel" && (
        <p className="text-xs text-muted-foreground">Harness workers across all threads. Project limits still apply. Changes take effect without restarting or stopping active workers.</p>
      )}
      {problem && <ErrorText className="text-xs">{problem}</ErrorText>}
    </li>
  );
}

function who(line: LoggedChange): string {
  return line.change.thread === null ? "you" : "a thread";
}

/** Spec 53 and 67: settings in groups by section, edited in place, and the history folded away. */
export function SettingsPage({ permissions, preferences, version, update, updateCheck, updateError, onCheck, onRestart, page, error, onChange, onUndo }: Props) {
  if (!page) {
    return error ? (
      <Page>
        <ErrorText>{error}</ErrorText>
      </Page>
    ) : null;
  }
  if (permissions) return <PermissionsPage rows={page.commandPermissions} error={error} onChange={onChange} />;
  const change = (key: string, value: string) => onChange(key, value, "Changed in settings");
  // Locked keys cannot be changed here, so they are left out rather than shown greyed.
  const notify = page.values.find((setting) => setting.key === NOTIFY && !setting.locked);
  const shownValues = page.values.filter((setting) => !setting.locked && setting.key !== NOTIFY && !ELSEWHERE.some((prefix) => setting.key.startsWith(prefix)));
  const sections = [...new Set(shownValues.map((setting) => setting.key.split(".")[0] ?? ""))];
  return (
    <Page title="General">
      <Appearance notify={notify} onChange={change} />
      {preferences}
      <section aria-label="Harness updates">
        <Panel className="gap-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-heading text-base font-semibold">
              Harness <span className="ml-1 text-sm font-normal text-muted-foreground">{version ?? "Version unavailable"}</span>
            </h3>
            {update ? (
              <Button onClick={onRestart}>Restart to update</Button>
            ) : (
              <Button variant="outline" disabled={updateCheck === "checking"} onClick={onCheck}>
                {updateCheck === "checking" ? "Checking…" : "Check for updates"}
              </Button>
            )}
          </div>
          <div role="status" className="text-sm text-muted-foreground empty:hidden">
            {update ? `Harness ${update} is ready to install.` : updateCheck === "current" ? "Harness is up to date." : null}
          </div>
          {updateError && <ErrorText>{updateError}</ErrorText>}
          <WhatsNew version={version} />
        </Panel>
      </section>
      {error && <ErrorText>{error}</ErrorText>}
      <details>
        <summary className="w-fit cursor-pointer rounded-lg px-1 py-1 text-sm font-medium select-none">Advanced</summary>
        <p className="mt-1 mb-3 px-1 text-xs text-muted-foreground">Everything in the settings file, and what has changed in it.</p>
        <div className="flex flex-col gap-4">
          {sections.map((section) => (
            <section key={section} aria-label={settingWords(section)}>
              <Panel className="@container gap-1">
                <h3 className="font-heading text-base font-semibold">{settingWords(section)}</h3>
                <ul className="flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.05]">
                  {shownValues
                    .filter((setting) => setting.key.split(".")[0] === section)
                    .map((setting) => (
                      <Setting key={setting.key} setting={setting} onChange={change} />
                    ))}
                </ul>
              </Panel>
            </section>
          ))}
          {page.log.length > 0 && (
            <Panel className="@container">
              <details>
                <summary className="cursor-pointer text-sm font-medium select-none">History ({page.log.length})</summary>
                <ul className="mt-3 flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.05]" aria-label="Settings log">
                  {page.log.map((line) => (
                    <li key={line.change.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2 text-sm @min-[36rem]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
                      <span className="font-medium" title={line.change.key}>
                        {label(line.change.key) || line.change.key}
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
