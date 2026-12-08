import { useState } from "react";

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
export function SettingsPage({ page, error, onChange, onUndo }: Props) {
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
      <h3 className={styles.heading}>Changes</h3>
      <div className={tables.card}>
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
      <div className={tables.card}>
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
