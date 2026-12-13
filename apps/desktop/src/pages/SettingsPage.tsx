import { useState } from "react";

import type { AgentOsSource } from "../contracts/AgentOsSource";
import type { LoggedChange } from "../contracts/LoggedChange";
import type { SettingValue } from "../contracts/SettingValue";
import type { SettingsPage as SettingsData } from "../contracts/SettingsPage";
import { ErrorText, Page, Panel, selectClass } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { settingWords } from "@/lib/utils";

interface Props {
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
  source: AgentOsSource | null;
  fetching: boolean;
  onFetch(): void;
}

/** Keys other sections own: the pickers live on Providers, the content source has its own group. */
const ELSEWHERE = ["pickers.", "agentOs."];

function label(key: string): string {
  return key.split(".").slice(1).map(settingWords).join(" · ");
}

/** `"a"` reads as a, and a missing value as unset. */
function shown(json: string | null): string {
  if (json === null) return "unset";
  return json.startsWith('"') ? (JSON.parse(json) as string) : json;
}

/** Spec 55: which version of the Agent OS content new threads use, and a fetch. */
function Source({ source, fetching, onFetch, onUse }: { source: AgentOsSource; fetching: boolean; onFetch(): void; onUse(ref: string): void }) {
  const [picked, setPicked] = useState(source.ref ?? "");
  if (source.kind === "unset") {
    return <p className="text-sm text-muted-foreground">No source set yet.</p>;
  }
  if (source.kind === "path") {
    return (
      <p className="text-sm text-muted-foreground">
        Local folder <code>{source.folder}</code>, read as it is.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Version"
          className={`version-picker ${selectClass} max-w-72`}
          value={picked}
          onChange={(event) => setPicked(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && event.currentTarget.matches(":open")) event.stopPropagation();
          }}
        >
          {source.ref === null && <option value="">default branch</option>}
          {source.refs.map((ref) => (
            <option key={ref} value={ref}>
              {ref}
            </option>
          ))}
        </select>
        {picked !== (source.ref ?? "") && (
          <Button variant="outline" onClick={() => onUse(picked)}>
            Use this version
          </Button>
        )}
        <Button variant="ghost" className="ml-auto" disabled={fetching} onClick={onFetch}>
          {fetching ? "Fetching…" : "Fetch newest"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Commit <code>{source.commit ? source.commit.slice(0, 12) : "none yet"}</code>. Open threads keep the version they started with.
      </p>
      {source.problem && <ErrorText>{source.problem}</ErrorText>}
    </div>
  );
}

/** One setting: its value, and an inline edit that saves on Enter. */
function Setting({ setting, onChange }: { setting: SettingValue; onChange(key: string, value: string): Promise<void> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const save = () => {
    if (draft === null) return;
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
      {problem && <ErrorText className="text-xs">{problem}</ErrorText>}
    </li>
  );
}

function who(line: LoggedChange): string {
  return line.change.thread === null ? "you" : "a thread";
}

/** Spec 53 and 67: settings in groups by section, edited in place, and the history folded away. */
export function SettingsPage({ version, update, updateCheck, updateError, onCheck, onRestart, page, error, onChange, onUndo, source, fetching, onFetch }: Props) {
  const [sourceProblem, setSourceProblem] = useState<string | null>(null);
  if (!page) {
    return error ? (
      <Page>
        <ErrorText>{error}</ErrorText>
      </Page>
    ) : null;
  }
  const change = (key: string, value: string) => onChange(key, value, "Changed in settings");
  // Locked keys cannot be changed here, so they are left out rather than shown greyed.
  const shownValues = page.values.filter((setting) => !setting.locked && !ELSEWHERE.some((prefix) => setting.key.startsWith(prefix)));
  const sections = [...new Set(shownValues.map((setting) => setting.key.split(".")[0] ?? ""))];
  return (
    <Page title="Settings">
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
        </Panel>
      </section>
      <section aria-label="Agent OS version">
        <Panel className="gap-3">
          <h3 className="font-heading text-base font-semibold">Agent OS version</h3>
          {source ? (
            <Source
              key={`${source.ref ?? ""}-${source.commit ?? ""}`}
              source={source}
              fetching={fetching}
              onFetch={onFetch}
              onUse={(ref) => {
                setSourceProblem(null);
                onChange("agentOs.ref", JSON.stringify(ref), "Chosen on the settings page").then(
                  () => undefined,
                  (failure: unknown) => setSourceProblem(failure instanceof Error ? failure.message : String(failure)),
                );
              }}
            />
          ) : (
            <p className="text-sm text-muted-foreground">Reading…</p>
          )}
          {sourceProblem && <ErrorText>{sourceProblem}</ErrorText>}
        </Panel>
      </section>
      {error && <ErrorText>{error}</ErrorText>}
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
                    {shown(line.change.before)} → {shown(line.change.after)}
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
    </Page>
  );
}
