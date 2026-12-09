import type { ResourceRow } from "../contracts/ResourceRow";
import type { Resources } from "../contracts/Resources";
import { ErrorText, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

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
    <Page
      title="Resources"
      description={
        <>
          Running agent processes and Harness itself
          {resources ? `, sampled every ${resources.sampleSeconds} s while this page is open` : ""}. CPU is the share of one core.
        </>
      }
    >
      {error && <ErrorText>{error}</ErrorText>}
      <Card className="py-1">
        {!resources ? (
          <p className="px-5 py-3 text-sm text-muted-foreground">Sampling…</p>
        ) : (
          <Table aria-label="Processes">
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Process</TableHead>
                <TableHead>Provider</TableHead>
                <TableHead>Thread</TableHead>
                <TableHead className="text-right">Memory</TableHead>
                <TableHead className="text-right">CPU</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {resources.rows.map((row) => (
                <TableRow key={row.pid}>
                  <TableCell className="pl-5">
                    {what(row)} <span className="text-xs text-muted-foreground">pid {row.pid}</span>
                  </TableCell>
                  <TableCell>{row.provider ?? ""}</TableCell>
                  <TableCell className="max-w-72 truncate">{row.threadTitle ?? row.thread ?? ""}</TableCell>
                  <TableCell className="text-right tabular-nums">{memory(row.memoryBytes)}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.cpuPercent === null ? "…" : `${row.cpuPercent.toFixed(0)} %`}</TableCell>
                  <TableCell className="pr-5 text-right">
                    {row.kind === "harness" ? null : (
                      <Button variant="outline" size="xs" aria-label={`Stop ${what(row)}`} onClick={() => onStop(row)}>
                        Stop
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
      {resources && resources.rows.length === 1 && <p className="text-sm text-muted-foreground">No agent is running.</p>}
    </Page>
  );
}
