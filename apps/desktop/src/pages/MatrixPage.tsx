import type { CapabilityMatrix } from "../contracts/CapabilityMatrix";
import type { CheckStatus } from "../contracts/CheckStatus";
import type { ProviderReport } from "../contracts/ProviderReport";
import type { ProviderStatus } from "../contracts/ProviderStatus";
import styles from "./MatrixPage.module.css";

type Loaded =
  | { state: "loading" }
  | { state: "ready"; matrix: CapabilityMatrix | null }
  | { state: "error"; message: string };

const STATUS_LABEL: Record<CheckStatus, string> = {
  pass: "works",
  fail: "broken",
  unsupported: "not offered",
  error: "error",
  notReached: "not reached",
};

const PROVIDER_LABEL: Record<ProviderStatus, string> = {
  ready: "ready",
  notInstalled: "not installed",
  notSignedIn: "not signed in",
  error: "error",
};

function Status({ status }: { status: CheckStatus }) {
  return <span className={`${styles.badge} ${styles[status]}`}>{STATUS_LABEL[status]}</span>;
}

function Provider({ report }: { report: ProviderReport }) {
  const status = report.statusDetail
    ? `${PROVIDER_LABEL[report.status]}: ${report.statusDetail}`
    : PROVIDER_LABEL[report.status];
  return (
    <section aria-label={report.provider}>
      <h3 className={styles.section}>{report.provider}</h3>
      <ul className={styles.facts}>
        <li>Status: {status}</li>
        {report.agent && <li>Adapter: {report.agent}</li>}
        {report.gateMode && (
          <li>
            Mode for write turns: <code>{report.gateMode}</code>
          </li>
        )}
        {report.peakMemoryBytes !== null && (
          <li>Peak memory: {Math.round(report.peakMemoryBytes / 1_048_576)} MB</li>
        )}
      </ul>
      <div className={styles.card}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Check</th>
              <th>Result</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            {report.checks.map((check) => (
              <tr key={check.id}>
                <td>{check.title}</td>
                <td>
                  <Status status={check.status} />
                </td>
                <td className={styles.detail}>{check.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

interface ProbeRun {
  running: boolean;
  lines: string[];
  error: string | null;
}

function ProbeControls({ probe, onRunProbe }: { probe: ProbeRun; onRunProbe(): void }) {
  return (
    <div className={styles.probe}>
      <button type="button" className={styles.button} disabled={probe.running} onClick={onRunProbe}>
        {probe.running ? "Probing…" : "Run probe"}
      </button>
      {probe.running && (
        <p className={styles.progress} aria-live="polite">
          {probe.lines.at(-1) ?? "Starting each provider's agent; this can take a few minutes."}
        </p>
      )}
      {probe.error && (
        <p className={styles.error} role="alert">
          {probe.error}
        </p>
      )}
    </div>
  );
}

export function MatrixPage({ loaded, probe, onRunProbe }: { loaded: Loaded; probe: ProbeRun; onRunProbe(): void }) {
  if (loaded.state === "loading") return null;
  const controls = <ProbeControls probe={probe} onRunProbe={onRunProbe} />;
  if (loaded.state === "error") {
    return (
      <>
        <p className={styles.empty}>Could not read the probe matrix: {loaded.message}</p>
        {controls}
      </>
    );
  }
  const { matrix } = loaded;
  if (!matrix || matrix.providers.length === 0) {
    return (
      <>
        <h2 className={styles.title}>Providers</h2>
        <div className={styles.card}>
          <p className={styles.empty}>No probe yet. Run the probe to check Claude Code, Codex and Gemini on this computer.</p>
        </div>
        {controls}
      </>
    );
  }
  const titles = matrix.providers[0]?.checks.map((check) => ({ id: check.id, title: check.title })) ?? [];
  return (
    <>
      <h2 className={styles.title}>Providers</h2>
      <p className={styles.meta}>
        Probe from {matrix.date} on {matrix.os}, Harness {matrix.harnessVersion}
      </p>
      {controls}
      <div className={styles.card}>
        <table className={styles.table} aria-label="Capability matrix">
          <thead>
            <tr>
              <th>Check</th>
              {matrix.providers.map((report) => (
                <th key={report.provider} className={styles.center}>
                  {report.provider}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {titles.map(({ id, title }) => (
              <tr key={id}>
                <td>{title}</td>
                {matrix.providers.map((report) => {
                  const check = report.checks.find((candidate) => candidate.id === id);
                  return (
                    <td key={report.provider} className={styles.center}>
                      <Status status={check?.status ?? "notReached"} />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {matrix.providers.map((report) => (
        <Provider key={report.provider} report={report} />
      ))}
    </>
  );
}
