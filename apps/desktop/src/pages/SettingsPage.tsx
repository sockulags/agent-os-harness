import { useState } from "react";

import type { AgentOsSource } from "../contracts/AgentOsSource";
import type { LoggedChange } from "../contracts/LoggedChange";
import type { SettingsPage as SettingsData } from "../contracts/SettingsPage";
import { ErrorText, Page, Panel, SectionTitle, fieldClass, selectClass } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

interface Props {
  page: SettingsData | null;
  error: string | null;
  onChange(key: string, value: string, reason: string): Promise<void>;
  onUndo(change: number): void;
  source: AgentOsSource | null;
  fetching: boolean;
  onFetch(): void;
}

/** Spec 55: where the agent-os content comes from, its commit, the refs, and a fetch. */
function Source({ source, fetching, onFetch, onUse }: { source: AgentOsSource; fetching: boolean; onFetch(): void; onUse(ref: string): void }) {
  const [picked, setPicked] = useState(source.ref ?? "");
  if (source.kind === "unset") {
    return (
      <p className="text-sm text-muted-foreground">
        No agent-os source yet. Set <code>agentOs.repo</code> (with <code>agentOs.ref</code> and <code>agentOs.folder</code>) or{" "}
        <code>agentOs.path</code> below.
      </p>
    );
  }
  if (source.kind === "path") {
    return (
      <p className="text-sm text-muted-foreground">
        Local folder <code>{source.folder}</code>, read as it is (<code>agentOs.path</code>). Remove it to use a version from{" "}
        <code>agentOs.repo</code>.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-[7rem_1fr] gap-x-4 gap-y-1.5 text-sm [&_dt]:text-muted-foreground">
        <dt>Repository</dt>
        <dd>
          <code>{source.repo}</code>
        </dd>
        <dt>Ref</dt>
        <dd>{source.ref ?? "default branch"}</dd>
        <dt>Commit</dt>
        <dd>
          <code>{source.commit ? source.commit.slice(0, 12) : "none yet"}</code>
        </dd>
        <dt>Folder</dt>
        <dd>
          <code>{source.folder ?? "none"}</code>
        </dd>
      </dl>
      {source.problem && <ErrorText>{source.problem}</ErrorText>}
      <div className="flex flex-wrap items-end gap-2">
        <label className={`${fieldClass} w-56`}>
          <span>Version</span>
          <select className={selectClass} value={picked} onChange={(event) => setPicked(event.target.value)}>
            {source.ref === null && <option value="">default branch</option>}
            {source.refs.map((ref) => (
              <option key={ref} value={ref}>
                {ref}
              </option>
            ))}
          </select>
        </label>
        <Button variant="outline" disabled={picked === (source.ref ?? "")} onClick={() => onUse(picked)}>
          Use this version
        </Button>
        <Button disabled={fetching} onClick={onFetch}>
          {fetching ? "Fetching…" : "Fetch newest"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">New threads use this commit. Threads already open keep the files they started with.</p>
    </div>
  );
}

/** `"a"` reads as a, and a missing value as unset. */
function shown(json: string | null): string {
  if (json === null) return "unset";
  return json.startsWith('"') ? (JSON.parse(json) as string) : json;
}

function who(line: LoggedChange): string {
  return line.change.thread === null ? "you" : `thread ${line.change.thread}`;
}

/** Spec 53: the effective global settings, a change form, the log with Undo, and the files. */
export function SettingsPage({ page, error, onChange, onUndo, source, fetching, onFetch }: Props) {
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  if (!page) {
    return error ? (
      <Page>
        <ErrorText>{error}</ErrorText>
      </Page>
    ) : null;
  }
  const submit = () => {
    // A refused change keeps what Lucas typed; the error shows above the log.
    onChange(key.trim(), value, reason.trim()).then(
      () => {
        setValue("");
        setReason("");
      },
      () => undefined,
    );
  };
  return (
    <Page
      title="Settings"
      description={
        <>
          Global file <code>{page.globalFile}</code> · log <code>{page.logFile}</code>. A project's own
          <code> .harness/settings.json</code> overrides these for its threads.
        </>
      }
    >
      <Panel className="px-5">
      <form
        className="grid grid-cols-[1fr_1fr_1.5fr_auto] items-end gap-2"
        aria-label="Change a setting"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label className={fieldClass}>
          <span>Key</span>
          <Input value={key} onChange={(event) => setKey(event.target.value)} placeholder="workers.maxParallel" />
        </label>
        <label className={fieldClass}>
          <span>Value</span>
          <Input value={value} onChange={(event) => setValue(event.target.value)} placeholder="JSON, or text" />
        </label>
        <label className={fieldClass}>
          <span>Reason</span>
          <Input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Why, for the log" />
        </label>
        <Button type="submit" disabled={!key.trim() || !reason.trim()}>
          Change
        </Button>
      </form>
      </Panel>
      {error && <ErrorText>{error}</ErrorText>}
      <section className="flex flex-col gap-3">
        <SectionTitle>agent-os</SectionTitle>
        <Panel className="px-5" role="region" aria-label="agent-os source">
          {source ? (
            <Source
              key={`${source.ref ?? ""}-${source.commit ?? ""}`}
              source={source}
              fetching={fetching}
              onFetch={onFetch}
              onUse={(ref) => {
                onChange("agentOs.ref", JSON.stringify(ref), "Chosen on the settings page").then(
                  () => undefined,
                  () => undefined,
                );
              }}
            />
          ) : (
            <p className="text-sm text-muted-foreground">Reading the agent-os source…</p>
          )}
        </Panel>
      </section>
      <section className="flex flex-col gap-3">
        <SectionTitle>Changes</SectionTitle>
        <Panel className="py-1">
          {page.log.length === 0 ? (
            <p className="px-5 py-3 text-sm text-muted-foreground">No changes yet.</p>
          ) : (
            <Table aria-label="Settings log">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">#</TableHead>
                  <TableHead>Key</TableHead>
                  <TableHead>Change</TableHead>
                  <TableHead>By</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.log.map((line) => (
                  <TableRow key={line.change.id}>
                    <TableCell className="pl-5 text-muted-foreground tabular-nums">{line.change.id}</TableCell>
                    <TableCell>
                      <code>{line.change.key}</code>
                      {line.change.scope === "project" ? <span className="text-xs text-muted-foreground"> project</span> : null}
                    </TableCell>
                    <TableCell className="max-w-56 truncate">
                      {shown(line.change.before)} → {shown(line.change.after)}
                    </TableCell>
                    <TableCell>{who(line)}</TableCell>
                    <TableCell className="max-w-64 truncate text-muted-foreground">{line.change.reason}</TableCell>
                    <TableCell className="pr-5 text-right">
                      {line.canUndo ? (
                        <Button variant="outline" size="xs" aria-label={`Undo change ${line.change.id}`} onClick={() => onUndo(line.change.id)}>
                          Undo
                        </Button>
                      ) : line.undoneBy !== null ? (
                        <span className="text-xs text-muted-foreground">undone by {line.undoneBy}</span>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Panel>
      </section>
      <section className="flex flex-col gap-3">
        <SectionTitle>In use</SectionTitle>
        <Panel className="py-1">
          <Table aria-label="Settings in use">
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Key</TableHead>
                <TableHead>Value</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.values.map((setting) => (
                <TableRow key={setting.key}>
                  <TableCell className="pl-5">
                    <code>{setting.key}</code>
                  </TableCell>
                  <TableCell className="max-w-96 truncate font-mono text-xs">
                    {shown(setting.value)}
                    {setting.inFile ? null : <span className="font-sans text-muted-foreground"> default</span>}
                  </TableCell>
                  <TableCell className="pr-5 text-right">
                    {setting.locked ? (
                      <span className="text-xs text-muted-foreground">locked</span>
                    ) : (
                      <Button
                        variant="ghost"
                        size="xs"
                        aria-label={`Edit ${setting.key}`}
                        onClick={() => {
                          setKey(setting.key);
                          setValue(setting.value.startsWith('"') ? shown(setting.value) : setting.value);
                        }}
                      >
                        Edit
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
      </section>
    </Page>
  );
}
