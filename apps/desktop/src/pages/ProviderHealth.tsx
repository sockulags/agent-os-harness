import type { CheckStatus } from "../contracts/CheckStatus";
import type { ProviderReport } from "../contracts/ProviderReport";
import type { ProviderStatus } from "../contracts/ProviderStatus";
import type { ProviderVersion } from "../contracts/ProviderVersion";
import type { VersionAction } from "../contracts/VersionAction";
import { ErrorText } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn, providerName } from "@/lib/utils";

export const PROVIDER_LABEL: Record<ProviderStatus, string> = {
  ready: "Ready",
  notInstalled: "Not installed",
  notSignedIn: "Not signed in",
  error: "Error",
};

const STATUS_LABEL: Record<CheckStatus, string> = {
  pass: "Works",
  fail: "Broken",
  unsupported: "Not offered",
  error: "Error",
  notReached: "Not reached",
};

const STATUS_CLASS: Record<CheckStatus, string> = {
  pass: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  fail: "bg-destructive/10 text-destructive",
  unsupported: "bg-muted text-muted-foreground",
  error: "bg-destructive/10 text-destructive",
  notReached: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
};

const VERSION_LABEL = {
  current: "Up to date", pending: "Awaiting check", verified: "Ready to switch", failed: "Check failed",
};

/** Spec 65: what went wrong, and nothing else. Checks a provider does not offer are not problems. */
export function Problems({ report }: { report: ProviderReport }) {
  const problems = report.checks.filter((check) => check.status === "fail" || check.status === "error");
  if (problems.length === 0 && report.status === "ready") {
    return null;
  }
  return (
    <ul className="flex flex-col gap-2 rounded-xl bg-amber-500/[0.07] px-3 py-2.5" aria-label={`Problems for ${providerName(report.provider)}`}>
      {report.status !== "ready" && report.statusDetail && (problems.length === 0 || report.status === "notSignedIn") && (
        <li className="text-sm">
          <span className="font-medium text-amber-950 dark:text-amber-200">{PROVIDER_LABEL[report.status]}</span>
          <span className="block text-xs text-muted-foreground">{report.statusDetail}</span>
        </li>
      )}
      {problems.map((check) => (
        <li key={check.id} className="text-sm">
          <span className="font-medium text-amber-950 dark:text-amber-200">{check.title}</span>
          <span className="block text-xs whitespace-pre-wrap text-muted-foreground">{check.detail}</span>
        </li>
      ))}
    </ul>
  );
}

type OnVersion = (provider: string | null, action: VersionAction) => void;

/** The adapter's version and the actions on it, inside the provider's own group. */
export function VersionRow({ version: v, busy, onChange }: { version: ProviderVersion; busy: boolean; onChange: OnVersion }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label={`Adapter for ${providerName(v.provider)}`}>
      <div className="mr-auto flex flex-wrap gap-x-3 text-muted-foreground">
        <span className="font-medium text-foreground">Adapter</span>
        <span>{v.active ? `Active ${v.active}` : "No verified version"}</span>
        <span>{v.target === "Installed" ? "Managed externally" : `Target ${v.target}`}</span>
        <span>{v.pinned ? "Pinned" : VERSION_LABEL[v.state]}</span>
      </div>
      {(v.canPin || v.pinned) && <Button size="xs" variant="outline" disabled={busy} onClick={() => onChange(v.provider, v.pinned ? "unpin" : "pin")}>{v.pinned ? "Unpin" : "Pin"}</Button>}
      {v.previous && <Button size="xs" variant="outline" disabled={busy} onClick={() => onChange(v.provider, "rollback")}>Roll back to {v.previous}</Button>}
      {v.state === "verified" && !v.pinned && <Button size="xs" disabled={busy} onClick={() => onChange(v.provider, "activate")}>Use {v.target}</Button>}
      <Button size="xs" variant="outline" disabled={busy || v.pinned} aria-label={`Sync ${providerName(v.provider)}`} onClick={() => onChange(v.provider, "sync")}>Sync</Button>
      {v.problem && <ErrorText className="basis-full">{v.problem}</ErrorText>}
    </div>
  );
}

/** Whether the adapter needs the user, so its row shows without opening the details. */
export function versionNeedsUser(v: ProviderVersion | undefined): boolean {
  return !!v && (v.problem !== null || (v.state === "verified" && !v.pinned) || v.state === "failed");
}

export function AllChecks({ report, className }: { report: ProviderReport; className?: string }) {
  return (
    <Table aria-label={`Checks for ${providerName(report.provider)}`} className={cn(className)}>
      <TableHeader>
        <TableRow>
          <TableHead>Check</TableHead>
          <TableHead>Result</TableHead>
          <TableHead>Detail</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {report.checks.map((check) => (
          <TableRow key={check.id}>
            <TableCell className="whitespace-normal">{check.title}</TableCell>
            <TableCell>
              <Badge className={STATUS_CLASS[check.status]}>{STATUS_LABEL[check.status]}</Badge>
            </TableCell>
            <TableCell className="text-xs whitespace-normal text-muted-foreground">{check.detail}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
