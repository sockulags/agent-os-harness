import type { ResourceRow } from "../contracts/ResourceRow";
import type { Resources } from "../contracts/Resources";
import tables from "./MatrixPage.module.css";
import styles from "./SettingsPage.module.css";
import forms from "./ThreadPage.module.css";

interface Props {
  resources: Resources | null;
  error: string | null;
  onStop(row: ResourceRow): void;
}

function what(row: ResourceRow): string {
  switch (row.kind) {
    case "harness":
      return "Harness";
    case "mainAgent":
      return "main agent";
    case "worker":
      return `${row.role ?? "worker"} ${row.worker ?? ""}`.trim();
  }
}

function memory(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024)).toLocaleString("en-US")} MB`;
}

/** Spec 56 and 57: every running agent process and Harness's own, with a stop for agents. */
export function ResourcesPage({ resources, error, onStop }: Props) {
  return (
    <>
      <h2 className={tables.title}>Resources</h2>
      <p className={tables.meta}>
        Running agent processes and Harness itself
        {resources ? `, sampled every ${resources.sampleSeconds} s while this page is open` : ""}. CPU is the share of
        one core.
      </p>
      {error && (
        <p className={forms.error} role="alert">
          {error}
        </p>
      )}
      <div className={`${tables.card} ${styles.keep}`}>
        {!resources ? (
          <p className={styles.empty}>Sampling…</p>
        ) : (
          <table className={tables.table} aria-label="Processes">
            <thead>
              <tr>
                <th>Process</th>
                <th>Provider</th>
                <th>Thread</th>
                <th>Memory</th>
                <th>CPU</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {resources.rows.map((row) => (
                <tr key={row.pid}>
                  <td>
                    {what(row)} <span className={styles.note}>pid {row.pid}</span>
                  </td>
                  <td>{row.provider ?? ""}</td>
                  <td>{row.threadTitle ?? row.thread ?? ""}</td>
                  <td>{memory(row.memoryBytes)}</td>
                  <td>{row.cpuPercent === null ? "…" : `${row.cpuPercent.toFixed(0)} %`}</td>
                  <td className={styles.action}>
                    {row.kind === "harness" ? null : (
                      <button type="button" className={forms.button} aria-label={`Stop ${what(row)}`} onClick={() => onStop(row)}>
                        Stop
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {resources && resources.rows.length === 1 && <p className={styles.note}>No agent is running.</p>}
    </>
  );
}
