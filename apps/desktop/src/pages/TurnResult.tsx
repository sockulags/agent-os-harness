import { IconAlertTriangle, IconCircleCheck, IconListCheck } from "@tabler/icons-react";

import { Button } from "@/components/ui/button";
import type { MediaFile } from "../contracts/MediaFile";
import type { ThreadView } from "../contracts/ThreadView";
import { backgroundCount } from "./runStatus";
import type { ReviewControls } from "./ThreadReview";
import { visibleSteps } from "./work-status";

export const REMAINING_MESSAGE = "Go on with the steps that are left in the task list.";

const count = (many: number, one: string) => `${many} ${one}${many === 1 ? "" : "s"}`;

/** What a finished turn left behind. Only facts Harness has: a question that changed nothing shows nothing. */
export function turnFacts(view: ThreadView) {
  const { run } = view;
  const last = [...view.items].reverse().find((item) => item.type === "agent" || item.type === "user" || item.type === "error");
  if (view.turnRunning || view.interrupted || view.uncertain || run.blocked || run.userPaused || backgroundCount(view) > 0 || last?.type !== "agent") return null;
  const files = last.diffs.length;
  const steps = visibleSteps(view.plan);
  const left = steps.filter((step) => step.status !== "completed").length;
  const failed = view.workers.filter((worker) => worker.state === "failed" && !worker.previousAttempt).length;
  const verified = Boolean(run.verified);
  const unverified = !verified && Boolean(run.qualityIssue);
  // A plan nobody has touched is a proposal, not work that remains.
  const started = left < steps.length;
  if (!files && !verified && !unverified && !failed && !(left && started)) return null;
  return { files, left: started ? left : 0, failed, verified, unverified, issue: run.qualityIssue };
}

export function TurnResult({ view, review, onSend }: {
  view: ThreadView;
  review: ReviewControls | null;
  onSend(message: string, attachments: MediaFile[]): void | Promise<boolean>;
}) {
  const facts = turnFacts(view);
  if (!facts) return null;
  const { files, left, failed, verified, unverified, issue } = facts;
  const look = files > 0 && review && <Button size="xs" variant="outline" onClick={() => review.show("Changes")}>Review changes</Button>;
  // The files stand right above, so alone the way to them needs no box.
  if (look && !verified && !unverified && !failed && !left) return <section aria-label="Result" className="-mt-1">{look}</section>;
  return (
    <section aria-label="Result" className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl bg-muted/50 px-3.5 py-2 text-xs text-muted-foreground [&_svg]:size-3.5 [&>span]:flex [&>span]:items-center [&>span]:gap-1.5">
      {verified && <span className="text-emerald-800 dark:text-emerald-300"><IconCircleCheck />Checks passed</span>}
      {unverified && <span className="text-foreground" title={issue}><IconAlertTriangle />Not verified</span>}
      {failed > 0 && <span className="text-red-800 dark:text-red-300"><IconAlertTriangle />{count(failed, "worker")} failed</span>}
      {left > 0 && <span><IconListCheck />{count(left, "step")} left</span>}
      <div className="ml-auto flex gap-1.5 empty:hidden">
        {left > 0 && <Button size="xs" variant="outline" onClick={() => void onSend(REMAINING_MESSAGE, [])}>Continue</Button>}
        {look}
      </div>
    </section>
  );
}
