import { useState } from "react";

import type { AgentOsSource } from "../contracts/AgentOsSource";
import type { LoggedChange } from "../contracts/LoggedChange";
import type { SettingsPage as Page } from "../contracts/SettingsPage";
import tables from "./MatrixPage.module.css";
import styles from "./SettingsPage.module.css";
import forms from "./ThreadPage.module.css";

interface Props {
  page: Page | null;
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
      <p className={styles.empty}>
        No agent-os source yet. Set <code>agentOs.repo</code> (with <code>agentOs.ref</code> and <code>agentOs.folder</code>) or{" "}
        <code>agentOs.path</code> below.
      </p>
    );
  }
  if (source.kind === "path") {
    return (
      <p className={styles.empty}>
        Local folder <code>{source.folder}</code>, read as it is (<code>agentOs.path</code>). Remove it to use a version from{" "}
        <code>agentOs.repo</code>.
      </p>
    );
  }
  return (
    <div className={styles.source}>
      <dl className={styles.facts}>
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
      {source.problem && (
        <p className={forms.error} role="alert">
          {source.problem}
        </p>
      )}
      <div className={styles.sourceActions}>
        <label className={forms.field}>
          <span>Version</span>
          <select className={forms.textInput} value={picked} onChange={(event) => setPicked(event.target.value)}>
            {source.ref === null && <option value="">default branch</option>}
            {source.refs.map((ref) => (
              <option key={ref} value={ref}>
                {ref}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className={forms.button} disabled={picked === (source.ref ?? "")} onClick={() => onUse(picked)}>
          Use this version
        </button>
        <button type="button" className={`${forms.button} ${forms.primary}`} disabled={fetching} onClick={onFetch}>
          {fetching ? "Fetching…" : "Fetch newest"}
        </button>
      </div>
      <p className={styles.note}>New threads use this commit. Threads already open keep the files they started with.</p>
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
      <p className={forms.error} role="alert">
        {error}
      </p>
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
    <>
      <h2 className={tables.title}>Settings</h2>
      <p className={tables.meta}>
        Global file <code>{page.globalFile}</code> · log <code>{page.logFile}</code>. A project's own
        <code> .harness/settings.json</code> overrides these for its threads.
      </p>
      <form
        className={styles.form}
        aria-label="Change a setting"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label className={forms.field}>
          <span>Key</span>
          <input className={forms.textInput} value={key} onChange={(event) => setKey(event.target.value)} placeholder="workers.maxParallel" />
        </label>
        <label className={forms.field}>
          <span>Value</span>
          <input className={forms.textInput} value={value} onChange={(event) => setValue(event.target.value)} placeholder="JSON, or text" />
        </label>
        <label className={forms.field}>
          <span>Reason</span>
          <input className={forms.textInput} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Why, for the log" />
        </label>
        <button type="submit" className={`${forms.button} ${forms.primary}`} disabled={!key.trim() || !reason.trim()}>
          Change
        </button>
      </form>
      {error && (
        <p className={forms.error} role="alert">
          {error}
        </p>
      )}
      <h3 className={styles.heading}>agent-os</h3>
      <div className={`${tables.card} ${styles.keep}`} role="region" aria-label="agent-os source">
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
          <p className={styles.empty}>Reading the agent-os source…</p>
        )}
      </div>
      <h3 className={styles.heading}>Changes</h3>
      <div className={`${tables.card} ${styles.keep}`}>
        {page.log.length === 0 ? (
          <p className={styles.empty}>No changes yet.</p>
        ) : (
          <table className={tables.table} aria-label="Settings log">
            <thead>
              <tr>
                <th>#</th>
                <th>Key</th>
                <th>Change</th>
                <th>By</th>
                <th>Reason</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {page.log.map((line) => (
                <tr key={line.change.id}>
                  <td>{line.change.id}</td>
                  <td>
                    <code>{line.change.key}</code>
                    {line.change.scope === "project" ? <span className={styles.note}> project</span> : null}
                  </td>
                  <td>
                    {shown(line.change.before)} → {shown(line.change.after)}
                  </td>
                  <td>{who(line)}</td>
                  <td>{line.change.reason}</td>
                  <td className={styles.action}>
                    {line.canUndo ? (
                      <button
                        type="button"
                        className={forms.button}
                        aria-label={`Undo change ${line.change.id}`}
                        onClick={() => onUndo(line.change.id)}
                      >
                        Undo
                      </button>
                    ) : line.undoneBy !== null ? (
                      <span className={styles.note}>undone by {line.undoneBy}</span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <h3 className={styles.heading}>In use</h3>
      <div className={`${tables.card} ${styles.keep}`}>
        <table className={tables.table} aria-label="Settings in use">
          <thead>
            <tr>
              <th>Key</th>
              <th>Value</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {page.values.map((setting) => (
              <tr key={setting.key}>
                <td>
                  <code>{setting.key}</code>
                </td>
                <td className={styles.value}>
                  {shown(setting.value)}
                  {setting.inFile ? null : <span className={styles.note}> default</span>}
                </td>
                <td className={styles.action}>
                  {setting.locked ? (
                    <span className={styles.note}>locked</span>
                  ) : (
                    <button
                      type="button"
                      className={forms.button}
                      aria-label={`Edit ${setting.key}`}
                      onClick={() => {
                        setKey(setting.key);
                        setValue(setting.value.startsWith('"') ? shown(setting.value) : setting.value);
                      }}
                    >
                      Edit
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
