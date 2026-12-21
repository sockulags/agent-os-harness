import type { Api } from "../api";
import { CrabJobs } from "./CrabJobs";
import type { ResourceRow } from "../contracts/ResourceRow";
import type { Resources } from "../contracts/Resources";
import { ErrorText, Page, Panel } from "@/components/page";
import { Button } from "@/components/ui/button";
import { providerName } from "@/lib/utils";

interface Props {
  api: Pick<Api, "crabQueue" | "cancelCrabJob">;
  resources: Resources | null;
  error: string | null;
  onStop(row: ResourceRow): void;
}

/** What a process is, as Lucas reads it; the worker id stays out of sight. */
function what(row: ResourceRow): string {
  switch (row.kind) {
    case "harness":
      return "Harness";
    case "mainAgent":
      return "Main agent";
    case "worker": {
      const role = row.role ?? "worker";
      return role.charAt(0).toUpperCase() + role.slice(1);
    }
  }
}

function memory(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024)).toLocaleString("en-US")} MiB`;
}

function cpu(percent: number | null): string {
  return percent === null ? "…" : `${percent.toFixed(0)} %`;
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="font-heading text-xl font-semibold tabular-nums @min-[28rem]:text-2xl">{value}</span>
    </div>
  );
}

function Process({ row, onStop }: { row: ResourceRow; onStop(row: ResourceRow): void }) {
  const label = row.kind === "worker" && row.worker ? `${what(row)} ${row.worker}` : what(row);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-2 py-2 text-sm @min-[28rem]:gap-4" aria-label={label}>
      <span className="flex flex-col @min-[28rem]:flex-row @min-[28rem]:items-center">
        <span className="font-medium @min-[28rem]:min-w-28">{what(row)}</span>
        <span className="text-xs text-muted-foreground @min-[28rem]:text-sm">{row.provider ? providerName(row.provider) : ""}</span>
      </span>
      <span className="text-right tabular-nums whitespace-nowrap">{memory(row.memoryBytes)}</span>
      <span className="w-12 text-right text-muted-foreground tabular-nums whitespace-nowrap">{cpu(row.cpuPercent)}</span>
      <Button variant="ghost" size="xs" aria-label={`Stop ${label}`} onClick={() => onStop(row)}>
        Stop
      </Button>
    </li>
  );
}

/** Spec 56, 57 and 66: what the app uses in total, then each thread's agents in one group. */
export function ResourcesPage({ api, resources, error, onStop }: Props) {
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
      <Panel className="@container flex-row flex-wrap justify-between gap-3" aria-label="In total">
        <Figure label={resources.privateAgentTrees ? "Private memory" : "Memory"} value={memory(total)} />
        <Figure label="CPU" value={cpu(cpuTotal)} />
        <Figure label="Agents" value={String(agents.length)} />
      </Panel>
      {resources.privateAgentTrees && agents.length > 0 && (
        <p className="text-xs text-muted-foreground">Agent figures include running child processes.</p>
      )}
      {api.crabQueue && <CrabJobs load={api.crabQueue} cancel={api.cancelCrabJob} />}
      {agents.length === 0 && <p className="text-sm text-muted-foreground">No agent is running.</p>}
      {threads.map((thread) => {
        const rows = agents.filter((row) => (row.thread ?? "") === thread);
        const title = rows[0]?.threadTitle ?? thread;
        return (
          <section key={thread} aria-label={title}>
            <Panel className="@container gap-2">
              <h3 className="border-b pb-2 font-heading text-sm font-semibold">{title}</h3>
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
