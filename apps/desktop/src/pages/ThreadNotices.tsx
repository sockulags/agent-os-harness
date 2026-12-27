import { IconAlertCircle, IconPlayerPlay } from "@tabler/icons-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { MediaFile } from "../contracts/MediaFile";
import type { ThreadView } from "../contracts/ThreadView";
import { waitingCards } from "./waiting";

/** Spec 71: minutes since a time, for "nothing new for 12 min". */
function minutesSince(at: string | null): number | null {
  const then = at ? new Date(at).getTime() : NaN;
  return Number.isNaN(then) ? null : Math.max(0, Math.floor((Date.now() - then) / 60_000));
}

export const CONTINUE_MESSAGE = "Continue where you stopped: Harness closed before your last turn finished. Check what is already done, and your workers with wait_workers, before you do anything again. Then go on.";
export const RESUME_MESSAGE = "Continue where you stopped: your last turn broke off before you were done. Check what is already done before you do anything again. Then go on.";
export const NUDGE_MESSAGE = "Nothing has happened in this thread for a while. If you are stuck, say what blocks you; otherwise go on, and check your workers with wait_workers.";

interface Props {
  view: ThreadView;
  held: boolean;
  onSend(message: string, attachments: MediaFile[]): void | Promise<boolean>;
}

/** Why the thread stands still, and the one thing that gets it going. */
export function StoppedNotices({ view, held, onSend }: Props) {
  const block = view.run.blocked;
  const waiting = view.queued.length > 0;
  // The answer gets the agent going, so the question keeps the only strong button.
  const asked = waitingCards(view).some(({ worker }) => !worker);
  const reviewing = block?.reviewState === "queued" || block?.reviewState === "running";
  const reviewed = !block?.refreshReview && block?.reviewState === "done";
  const blockTitle = block?.reviewState === "queued" ? "Independent review queued"
    : block?.reviewState === "running" ? "Independent review in progress"
    : reviewed ? "Review returned"
    : block?.needsReview ? "Waiting for review"
    : "Verification blocked";
  return (
    <>
      {view.interrupted && !view.uncertain && !block && !view.turnRunning && !held && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-foreground/[0.03] px-4 py-3 text-sm" role="status" aria-label="Interrupted">
          <span className="flex-auto basis-48">
            Harness closed before the agent was done.
            {view.questionLost && " The agent was waiting for your answer. It asks again if it still needs it."}
            {asked ? " It goes on when you answer." : waiting && " Send the waiting message to go on."}
          </span>
          {!waiting && !asked && <Button size="sm" onClick={() => onSend(CONTINUE_MESSAGE, [])}>
            <IconPlayerPlay data-icon="inline-start" />
            Continue
          </Button>}
        </div>
      )}
      {block && !view.turnRunning && (
        <section role="status" aria-label="Run blocked" className={cn(
          "rounded-xl border px-4 py-3 text-sm",
          reviewing ? "border-teal-600/25 bg-teal-500/5" : "bg-foreground/[0.03]",
        )}>
          <h3 className="font-semibold">{blockTitle}</h3>
          <p className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap wrap-anywhere">
            {block.reason}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3 empty:hidden">
            {block.pullRequest && (
              <a className="text-teal-800 underline underline-offset-4 dark:text-teal-300" href={block.pullRequest} target="_blank" rel="noreferrer">View PR</a>
            )}
          </div>
        </section>
      )}
    </>
  );
}

interface TroubleProps extends Props {
  onSteer(): void;
  onStopWorker(worker: string): void;
  stopTurn(): void;
  /** Opens the worker's row, with what it did. */
  showWorker(worker: string): void;
}

/** A turn that fails over and over, or has gone quiet. */
export function TroubleNotices({ view, held, onSend, onSteer, onStopWorker, stopTurn, showWorker }: TroubleProps) {
  // It is the user the thread waits for then, not the agent.
  const asked = waitingCards(view).length > 0;
  const failing = view.repeatedFailure;
  const where = failing?.worker && view.workers.find(({ id }) => id === failing.worker)?.title;
  return (
    <>
      {view.repeatedFailure && !held && (
        <div role="status" aria-label="Repeated failures" className="flex flex-wrap items-center gap-2 rounded-xl border border-red-500/40 bg-red-500/5 px-4 py-3 text-sm">
          <IconAlertCircle className="size-4.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden />
          <span className="min-w-0 flex-auto basis-48 wrap-anywhere">
            <span className="font-medium">{view.repeatedFailure.title}</span> failed {view.repeatedFailure.count} times in a row{where ? ` in “${where}”` : ""}.
          </span>
          {failing?.worker && <Button size="sm" variant="outline" onClick={() => showWorker(failing.worker!)}>See what it did</Button>}
          <Button size="sm" variant="outline" onClick={() => {
            const worker = view.repeatedFailure?.worker;
            if (worker) onStopWorker(worker);
            else if (view.turnRunning) stopTurn();
          }}>
            {view.repeatedFailure.worker ? "Stop that step" : "Stop the work"}
          </Button>
        </div>
      )}
      {view.stalled && !held && !asked && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-foreground/[0.03] px-4 py-3 text-sm" role="status" aria-label="Seems stuck">
          <span className="flex-auto basis-44">
            <strong className="font-medium">{`Nothing new for ${minutesSince(view.lastActivityAt) ?? "a few"} min`}</strong>
          </span>
          <Button
            size="sm"
            variant="outline"
            title="Asks the agent for an update"
            onClick={async () => {
              const sent = await onSend(NUDGE_MESSAGE, []);
              // Steering acts on the whole queue, so wait until it includes this request.
              if (sent !== false && view.turnRunning) onSteer();
            }}
          >
            Ask for an update
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-red-700 dark:text-red-300"
            title="Stop this thread’s active turn and all running or queued workers"
            onClick={() => {
              for (const worker of view.workers) if (worker.state === "running" || worker.state === "queued") onStopWorker(worker.id);
              if (view.turnRunning) stopTurn();
            }}
          >
            Stop
          </Button>
        </div>
      )}
    </>
  );
}
