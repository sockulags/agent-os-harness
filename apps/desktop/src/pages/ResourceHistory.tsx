import { Panel } from "@/components/page";
import type { Resources } from "@/contracts/Resources";

export function totals({ rows }: Resources) {
  const measured = rows.filter(row => row.cpuPercent !== null);
  return {
    memory: Math.round(rows.reduce((sum, row) => sum + row.memoryBytes, 0) / 1048576),
    cpu: rows.length && !measured.length ? null : measured.reduce((sum, row) => sum + (row.cpuPercent ?? 0), 0),
    partial: measured.length > 0 && measured.length < rows.length,
    agents: rows.filter(row => row.kind !== "harness").length,
  };
}

export type Sample = ReturnType<typeof totals> & { time: number };

function clock(time: number) {
  return new Date(time).toLocaleTimeString(undefined, { hour12: false });
}

function Trend({ label, unit, values }: { label: string; unit: string; values: (number | null)[] }) {
  const peak = Math.max(0, ...values.map(value => value ?? 0));
  const measured = values.some(value => value !== null);
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap justify-between gap-1 text-sm">
        <span className="font-medium">{label}</span>
        <span className="w-32 max-w-full text-muted-foreground tabular-nums">{measured ? `Peak ${Math.round(peak)} ${unit}` : "Waiting for data"}</span>
      </div>
      <div aria-hidden className="mt-2 flex h-14 items-end gap-px border-b bg-muted/40">
        {values.map((value, i) => <span key={i} className="max-w-3 flex-1 rounded-t-sm bg-primary/80"
          style={{ height: !value ? 0 : Math.max(2, 100 * value / Math.max(1, peak)) + "%" }} />)}
      </div>
    </div>
  );
}

export function ResourceHistory({ samples }: { samples: Sample[] }) {
  const start = samples[0];
  const end = samples.at(-1);
  return (
    <Panel className="gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h3 className="text-sm font-semibold">Recent usage</h3>
        <span className="w-36 max-w-full text-xs tabular-nums text-muted-foreground">{start && end ? `${clock(start.time)} – ${clock(end.time)}` : "Collecting samples…"}</span>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Trend label="Memory" unit="MiB" values={samples.map(s => s.memory)} />
        <Trend label="CPU" unit="%" values={samples.map(s => s.cpu)} />
      </div>
      <p className="text-sm text-muted-foreground">Last 60 samples while Activity is open. Each bar is one sample. CPU is measured per core. An asterisk (*) marks incomplete CPU readings.</p>
      <details>
        <summary className="cursor-pointer text-sm font-medium"><span className="inline-block w-44 max-w-full tabular-nums">Sample values ({samples.length})</span></summary>
        <div className="mt-2 max-h-52 overflow-auto" tabIndex={0}>
          <table className="w-full text-right text-sm tabular-nums" aria-label="Recent usage samples">
            <thead><tr><th className="text-left">Time</th><th>Memory</th><th>CPU</th><th>Agents</th></tr></thead>
            <tbody>{samples.slice().reverse().map((s, i) =>
              <tr key={i} className="border-t"><td className="py-1 text-left">{clock(s.time)}</td><td>{s.memory} MiB</td>
                <td>{s.cpu === null ? "—" : s.cpu.toFixed(1) + " %" + (s.partial ? "*" : "")}</td><td>{s.agents}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </Panel>
  );
}
