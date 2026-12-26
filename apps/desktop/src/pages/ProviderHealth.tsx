import { type ReactNode, useState } from "react";
import { plain } from "@/lib/plain";
import { IconAlertTriangle, IconCheck } from "@tabler/icons-react";

import { CHECKS, problemsIn } from "./checkWords";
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
  fail: "Failed",
  unsupported: "Not offered",
  error: "Test stopped",
  notReached: "Not tested",
};

const STATUS_CLASS: Record<CheckStatus, string> = {
  pass: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  fail: "bg-destructive/10 text-destructive",
  unsupported: "bg-muted text-muted-foreground",
  error: "bg-destructive/10 text-destructive",
  notReached: "bg-muted text-muted-foreground",
};

const VERSION_LABEL = {
  current: "Up to date", pending: "Not tested yet", verified: "Tested and ready", failed: "Failed its test",
};

/** The recorded words behind a plain sentence, for a bug report or a closer look. */
export function TechnicalDetail({ children }: { children: string }) {
  if (!children) return null;
  return (
    <details className="mt-1 text-xs text-muted-foreground">
      <summary className="w-fit cursor-pointer rounded-md select-none">Technical details</summary>
      <p className="mt-1 font-mono whitespace-pre-wrap wrap-anywhere">{children}</p>
    </details>
  );
}

/** Spec 65: what went wrong, what it means and what to do. What could touch files stands out. */
export function Problems({ report, onRunning, test }: { report: ProviderReport; /** Leads to the running agents, where one can be ended. */ onRunning?(): void; /** Tests the provider again. */ test?: ReactNode }) {
  const problems = problemsIn(report);
  if (problems.length === 0) return null;
  return (
    <ul className="flex flex-col gap-2" aria-label={`Problems for ${providerName(report.provider)}`}>
      {problems.map((problem, index) => (
        <li key={problem.id} className={cn("rounded-xl px-3 py-2.5 text-sm", problem.unsafe ? "bg-destructive/[0.07] ring-1 ring-destructive/25" : "bg-foreground/[0.05]")}>
          <p className={cn("flex items-start gap-1.5 font-medium", problem.unsafe && "text-destructive")}>
            {problem.unsafe && <IconAlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />}
            {problem.title}
          </p>
          <p className="mt-0.5 whitespace-pre-wrap">{problem.means}</p>
          {problem.next && !(problem.id === "cancel" && onRunning) && <p className="mt-0.5 text-muted-foreground">{problem.next}</p>}
          {(problem.id === "cancel" && onRunning || index === 0 && test) && <div className="mt-2 flex flex-wrap gap-2">
            {problem.id === "cancel" && onRunning && <Button size="sm" variant="outline" onClick={onRunning}>See running agents</Button>}
            {index === 0 && test}
          </div>}
          {/* The details under the provider have every check in its own words. */}
          {!report.checks.some(({ id }) => id === problem.id) && <TechnicalDetail>{problem.detail}</TechnicalDetail>}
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
        <span>{v.active ? `Active ${v.active}` : "No tested version"}</span>
        <span>{v.target === "Installed" ? "Installed by you" : v.target !== v.active && `Recommended ${v.target}`}</span>
        <span>{v.pinned ? "Pinned" : VERSION_LABEL[v.state]}</span>
      </div>
      {(v.canPin || v.pinned) && <Button size="xs" variant="outline" disabled={busy} onClick={() => onChange(v.provider, v.pinned ? "unpin" : "pin")}>{v.pinned ? "Unpin" : "Pin"}</Button>}
      {v.previous && <Button size="xs" variant="outline" disabled={busy} onClick={() => onChange(v.provider, "rollback")}>Roll back to {v.previous}</Button>}
      {v.state === "verified" && !v.pinned && <Button size="xs" disabled={busy} onClick={() => onChange(v.provider, "activate")}>Use {v.target}</Button>}
      <Button size="xs" variant="outline" disabled={busy || v.pinned} aria-label={`Sync ${providerName(v.provider)}`} onClick={() => onChange(v.provider, "sync")}>Sync</Button>
      {v.problem && <ErrorText className="basis-full">{plain(v.problem)}</ErrorText>}
      <p className="basis-full text-xs text-muted-foreground">
        The adapter is the program that connects Harness to {providerName(v.provider)}. Sync {v.target === "Installed" ? "tests the one you installed" : "gets and tests the recommended version"}, which uses a little of your usage.{(v.canPin || v.pinned) && " Pin keeps the current version."}
      </p>
    </div>
  );
}

/** Whether the adapter needs the user, so its row shows without opening the details. */
export function versionNeedsUser(v: ProviderVersion | undefined): boolean {
  return !!v && (v.problem !== null || (v.state === "verified" && !v.pinned) || v.state === "failed");
}

export function AllChecks({ report, className }: { report: ProviderReport; className?: string }) {
  // What works is one line until someone asks which.
  const [all, setAll] = useState(false);
  const passed = report.checks.filter(({ status }) => status === "pass").length;
  const shown = all || passed < 2 ? report.checks : report.checks.filter(({ status }) => status !== "pass");
  const more = !all && passed > 1 && <button type="button" className="flex items-center gap-1.5 py-1.5 text-sm hover:underline pointer-coarse:min-h-10" onClick={() => setAll(true)}>
    <IconCheck className="size-4 text-emerald-700 dark:text-emerald-300" aria-hidden />{passed} {passed === report.checks.length ? "checks passed, all of them" : "checks passed"}
  </button>;
  if (!shown.length) return more;
  return <>
    {more}
    <Table aria-label={`Checks for ${providerName(report.provider)}`} className={cn(className)}>
      <TableHeader>
        <TableRow>
          <TableHead>Check</TableHead>
          <TableHead>Result</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {shown.map((check) => (
          <TableRow key={check.id}>
            <TableCell className="whitespace-normal">
              {CHECKS[check.id].title}
              {check.status !== "pass" && <span className="block text-xs text-muted-foreground">{CHECKS[check.id].about}</span>}
              {check.status !== "pass" && check.detail && <span className="mt-0.5 block font-mono text-xs text-muted-foreground wrap-anywhere">{check.detail}</span>}
            </TableCell>
            <TableCell className="align-top">
              <Badge className={STATUS_CLASS[check.status]}>{STATUS_LABEL[check.status]}</Badge>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  </>;
}
