import type { CapabilityMatrix } from "../contracts/CapabilityMatrix";
import type { CheckStatus } from "../contracts/CheckStatus";
import type { ProviderReport } from "../contracts/ProviderReport";
import type { ProviderStatus } from "../contracts/ProviderStatus";
import { IconPlayerPlay } from "@tabler/icons-react";

import { ErrorText, Page, SectionTitle } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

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

const STATUS_CLASS: Record<CheckStatus, string> = {
  pass: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  fail: "bg-destructive/10 text-destructive",
  unsupported: "bg-muted text-muted-foreground",
  error: "bg-destructive/10 text-destructive",
  notReached: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
};

function Status({ status }: { status: CheckStatus }) {
  return <Badge className={STATUS_CLASS[status]}>{STATUS_LABEL[status]}</Badge>;
}

function Provider({ report }: { report: ProviderReport }) {
  const status = report.statusDetail
    ? `${PROVIDER_LABEL[report.status]}: ${report.statusDetail}`
    : PROVIDER_LABEL[report.status];
  return (
    <section className="flex flex-col gap-3" aria-label={report.provider}>
      <SectionTitle>{report.provider}</SectionTitle>
      <ul className="flex flex-col gap-0.5 text-sm text-muted-foreground">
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
      <Card className="py-1">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Check</TableHead>
              <TableHead>Result</TableHead>
              <TableHead>Detail</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.checks.map((check) => (
              <TableRow key={check.id}>
                <TableCell className="pl-5">{check.title}</TableCell>
                <TableCell>
                  <Status status={check.status} />
                </TableCell>
                <TableCell className="text-xs whitespace-normal text-muted-foreground">{check.detail}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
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
    <div className="flex flex-col gap-2">
      <div>
        <Button variant="outline" disabled={probe.running} onClick={onRunProbe}>
          <IconPlayerPlay data-icon="inline-start" />
          {probe.running ? "Probing…" : "Run probe"}
        </Button>
      </div>
      {probe.running && (
        <p className="font-mono text-xs text-muted-foreground" aria-live="polite">
          {probe.lines.at(-1) ?? "Starting each provider's agent; this can take a few minutes."}
        </p>
      )}
      {probe.error && <ErrorText>{probe.error}</ErrorText>}
    </div>
  );
}

export function MatrixPage({ loaded, probe, onRunProbe }: { loaded: Loaded; probe: ProbeRun; onRunProbe(): void }) {
  if (loaded.state === "loading") return null;
  const controls = <ProbeControls probe={probe} onRunProbe={onRunProbe} />;
  if (loaded.state === "error") {
    return (
      <Page title="Providers">
        <p className="text-sm text-muted-foreground">Could not read the probe matrix: {loaded.message}</p>
        {controls}
      </Page>
    );
  }
  const { matrix } = loaded;
  if (!matrix || matrix.providers.length === 0) {
    return (
      <Page title="Providers">
        <Card className="px-5">
          <p className="text-sm text-muted-foreground">No probe yet. Run the probe to check Claude Code, Codex and Gemini on this computer.</p>
        </Card>
        {controls}
      </Page>
    );
  }
  const titles = matrix.providers[0]?.checks.map((check) => ({ id: check.id, title: check.title })) ?? [];
  return (
    <Page title="Providers" description={`Probe from ${matrix.date} on ${matrix.os}, Harness ${matrix.harnessVersion}`}>
      {controls}
      <Card className="py-1">
        <Table aria-label="Capability matrix">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Check</TableHead>
              {matrix.providers.map((report) => (
                <TableHead key={report.provider} className="text-center">
                  {report.provider}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {titles.map(({ id, title }) => (
              <TableRow key={id}>
                <TableCell className="pl-5">{title}</TableCell>
                {matrix.providers.map((report) => {
                  const check = report.checks.find((candidate) => candidate.id === id);
                  return (
                    <TableCell key={report.provider} className="text-center">
                      <Status status={check?.status ?? "notReached"} />
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      {matrix.providers.map((report) => (
        <Provider key={report.provider} report={report} />
      ))}
    </Page>
  );
}
