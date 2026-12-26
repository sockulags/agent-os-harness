import type { VerificationSnapshot } from "@/contracts/VerificationSnapshot";
import type { VerificationStatus } from "@/contracts/VerificationStatus";
import type { ThreadReview } from "@/contracts/ThreadReview";
import type { RunState } from "@/contracts/RunState";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const verificationLabel: Record<VerificationStatus, string> = {
  current: "Evidence matches",
  stale: "Evidence out of date",
  unconfirmed: "Evidence uncertain",
  pending: "Not checked yet",
  blocked: "Checks not finished",
  failed: "Check failed",
  closed: "Closed without verification",
  interrupted: "Interrupted",
};

const guidance: Record<VerificationStatus, string> = {
  current: "Nothing has changed since the checks ran. You can see the evidence for each point below.",
  stale: "Something has changed since the checks ran, so the report may no longer be right. Ask the agent to run the checks again.",
  unconfirmed: "Harness cannot tell whether the report is about the files as they are now. Ask the agent to run the checks again.",
  pending: "The work has no approved report yet. The results so far may change.",
  blocked: "Some points have no evidence yet. Ask the agent to finish the checks.",
  failed: "Look at the failed check and its log before you go on.",
  closed: "You closed this work before everything was checked.",
  interrupted: "Look at the latest changes and what is left before you go on.",
};

export function VerificationNotice({ snapshot, onAnswer }: { snapshot: VerificationSnapshot; /** Leads to the question that the checks wait for. */ onAnswer?(): void }) {
  const { status, revision } = snapshot;
  return <section className={cn("mb-3 rounded-xl border p-3",
    status === "current" ? "border-teal-600/25 bg-teal-500/5" :
    status === "failed" ? "border-red-500/30 bg-red-500/5" : "bg-foreground/[0.03]")}>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <strong>{verificationLabel[status]}</strong>
      {revision && <span className="text-xs text-muted-foreground">Report commit <code title={revision}>{revision.slice(0, 10)}</code></span>}
    </div>
    <p className="mt-1 text-[0.8125rem]">{status === "blocked" && onAnswer ? "They have not run to the end. The agent stopped to ask you something first." : guidance[status]}</p>
    {status === "blocked" && onAnswer && <Button size="xs" variant="outline" className="mt-2" onClick={onAnswer}>Go to the question</Button>}
    {snapshot.outcome && <p className="mt-2 text-[0.8125rem]"><span className="text-muted-foreground">Goal: </span>{snapshot.outcome}</p>}
    {!!snapshot.retired.length && <p className="mt-1 text-xs text-muted-foreground">No longer required · {snapshot.retired.join(" · ")}</p>}
  </section>;
}

// Keep missing criteria visible even when the report only lists successful checks.
export function verificationRows(data: ThreadReview) {
  const criteria = data.verification?.criteria ?? [];
  const claims = data.claims.map(row => {
    const required = criteria.includes(row.claim) && !row.artifacts.some(a => a.side === "log");
    const historical = row.verdict === "VERIFIED" && data.verification &&
      (data.verification.status !== "current" || row.artifacts.some(a => a.side === "log"));
    return { ...row, required, verdict: historical ? "Passed, says the agent" : row.verdict };
  });
  const missing = criteria.filter(c => !claims.some(row => row.required && row.claim === c))
    .map(claim => ({ claim, required: true, verdict: "Missing", check: "", artifacts: [] }));
  // What the user has to look at comes before what passed.
  const passed = (row: { verdict: string }) => row.verdict === "VERIFIED" || row.verdict === "Passed, says the agent";
  return [...missing, ...claims.filter(c => c.required), ...claims.filter(c => !c.required)].sort((a, b) => Number(passed(a)) - Number(passed(b)));
}

export function RunGoal({ run, snapshot }: { run: RunState; snapshot?: VerificationSnapshot }) {
  return <>
    {run.acceptance && (
      <p title={run.acceptance} className="line-clamp-3 leading-relaxed font-medium wrap-anywhere">
        Done when {snapshot?.outcome || run.acceptance}
      </p>
    )}
    {run.decisions?.map((decision, index) => (
      <div key={index} className="text-sm wrap-anywhere">
        {decision.previousCheck && <div>Previous check · {decision.previousCheck}</div>}
        <div>{decision.instruction}</div>
        {decision.action === "close" && <div>Closed by you without verification</div>}
        {decision.action === "interrupt" && <div>Interrupted</div>}
      </div>
    ))}
    {run.qualityIssue && !run.blocked && (
      <details className="rounded-lg bg-foreground/[0.05] px-2 py-1.5 leading-relaxed wrap-anywhere">
        <summary className="cursor-pointer">Verification needs attention</summary>
        <p className="pt-1">{run.qualityIssue}</p>
      </details>
    )}
  </>;
}
