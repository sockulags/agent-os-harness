import type { ResourceRow } from "../contracts/ResourceRow";
import type { Resources } from "../contracts/Resources";
import { ErrorText, Page, Panel } from "@/components/page";
import { Button } from "@/components/ui/button";
import { providerName } from "@/lib/utils";

interface Props {
  resources: Resources | null;
  error: string | null;
  onStop(row: ResourceRow): void;
}

/** What a process is, as Lucas reads it; the worker id stays out of sight. */
function what(row: ResourceRow): string {
  switch (row.kind) {
    case "harness":
      return "Agent OS";
    case "mainAgent":
      return "Main agent";
    case "worker": {
      const role = row.role ?? "worker";
      return role.charAt(0).toUpperCase() + role.slice(1);
    }
  }
}

function memory(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024)).toLocaleString("en-US")} MB`;
}

function cpu(percent: number | null): string {
  return percent === null ? "…" : `${percent.toFixed(0)} %`;
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="font-heading text-2xl font-semibold tabular-nums">{value}</span>
    </div>
  );
}

function Process({ row, onStop }: { row: ResourceRow; onStop(row: ResourceRow): void }) {
  const label = row.kind === "worker" && row.worker ? `${what(row)} ${row.worker}` : what(row);
  return (
    <li className="flex items-center gap-3 py-2 text-sm" aria-label={label}>
      <span className="min-w-28">{what(row)}</span>
      <span className="text-muted-foreground">{row.provider ? providerName(row.provider) : ""}</span>
      <span className="ml-auto w-20 text-right tabular-nums">{memory(row.memoryBytes)}</span>
      <span className="w-12 text-right text-muted-foreground tabular-nums">{cpu(row.cpuPercent)}</span>
      <Button variant="ghost" size="xs" aria-label={`Stop ${label}`} onClick={() => onStop(row)}>
        Stop
      </Button>
    </li>
  );
}

/** Spec 56, 57 and 66: what the app uses in total, then each thread's agents in one group. */
export function ResourcesPage({ resources, error, onStop }: Props) {
  if (!resources) {
    return (
      <Page title="Resources">
        {error ? <ErrorText>{error}</ErrorText> : <p className="text-sm text-muted-foreground">Sampling…</p>}
      </Page>
    );
  }
  const agents = resources.rows.filter((row) => row.kind !== "harness");
  const total = resources.rows.reduce((sum, row) => sum + row.memoryBytes, 0);
  const cpuTotal = resources.rows.reduce((sum, row) => sum + (row.cpuPercent ?? 0), 0);
  const threads = [...new Set(agents.map((row) => row.thread ?? ""))];
  return (
    <Page title="Resources">
      {error && <ErrorText>{error}</ErrorText>}
      <Panel className="flex-row gap-10 px-5" aria-label="In total">
        <Figure label="Memory" value={memory(total)} />
        <Figure label="CPU" value={cpu(cpuTotal)} />
        <Figure label="Agents" value={String(agents.length)} />
      </Panel>
      {agents.length === 0 && <p className="text-sm text-muted-foreground">No agent is running.</p>}
      {threads.map((thread) => {
        const rows = agents.filter((row) => (row.thread ?? "") === thread);
        const title = rows[0]?.threadTitle ?? thread;
        return (
          <section key={thread} aria-label={title}>
            <Panel className="gap-1 px-5">
              <h3 className="truncate font-heading text-sm font-semibold">{title}</h3>
              <ul className="flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.05]">
                {rows.map((row) => (
                  <Process key={row.pid} row={row} onStop={onStop} />
                ))}
              </ul>
            </Panel>
          </section>
        );
      })}
    </Page>
  );
}
