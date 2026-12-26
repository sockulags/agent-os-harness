import { RunGoal } from "./Verification";
import { IconAlertCircle, IconLayoutSidebarRight } from "@tabler/icons-react";
import { memo, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PANEL } from "@/lib/glass";
import { cn } from "@/lib/utils";

import type { ThreadView } from "../contracts/ThreadView";
import { ReviewLinks, type ReviewControls } from "./ThreadReview";
import { overview } from "./work-status";
import { Group, Step, Subagent, type Steering, type StepProps } from "./WorkSteps";
import { TaskGraph, TaskList, workersOf } from "./WorkTasks";
export { hasOpenQuestion } from "./work-status";

interface CardProps extends Steering {
  view: ThreadView;
  review: ReviewControls | null;
  Item: StepProps["Item"];
  onStop(worker: string): void;
}

/** How far the work has come, what it is for, then one row per task or worker. */
export const WorkCard = memo(function WorkCard({ view, review, Item, onStop, className, ...steering }: CardProps & { className?: string }) {
  const { plan, subagents, run, graph } = view;
  const { rows, groups, previous, progress, done, dots } = overview(view);
  const working = rows.length > 0 || subagents.length > 0;
  const stage = run.stage && run.stage !== "none" ? run.stage.replaceAll("-", " ") : null;
  const state = [run.paused ? "paused" : run.phase === "ended" ? "ended" : null].filter(Boolean).join(" · ");
  // A task shows its own workers; only work outside the tasks needs a row of its own.
  const placed = new Set(graph?.flatMap((node) => workersOf(node, view.workers).map((worker) => worker.id)));
  const loose = rows.map((row, index) => ({ ...row, dot: groups[index]!, workers: row.workers.filter((worker) => !placed.has(worker.id)) }))
    .filter((row) => row.workers.length > 0);
  return (
    <section className={cn("w-72 shrink-0 self-start rounded-2xl p-1.5 text-xs", PANEL, className)} aria-label={working || previous.length || plan.length || graph ? "Workers" : "Work overview"}>
      <div className="mb-1 flex flex-col gap-2 px-2.5 pt-2 pb-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-sm font-semibold wrap-anywhere first-letter:uppercase">{dots.length ? progress : stage}</span>
          {state && <span className="text-muted-foreground first-letter:uppercase">{state}</span>}
        </div>
        {dots.length > 1 && (
          <div className="h-1 overflow-hidden rounded-full bg-foreground/10" aria-hidden>
            <div className="h-full rounded-full bg-teal-600 transition-[width] motion-reduce:transition-none dark:bg-teal-400" style={{ width: `${(100 * done) / dots.length}%` }} />
          </div>
        )}
        <RunGoal run={run} snapshot={review?.data?.verification} />
      </div>
      {graph && <TaskGraph graph={graph} workers={view.workers} Item={Item} onStop={onStop} {...steering} />}
      {loose.length > 0 && (
        <ul className={cn("flex flex-col gap-0.5", graph && "mt-1.5 border-t pt-1.5")}>
          {loose.map((row) =>
            row.name === null ? (
              row.workers.map((worker) => <Step key={worker.id} worker={worker} Item={Item} onStop={() => onStop(worker.id)} {...steering} />)
            ) : (
              <Group key={row.name} dot={row.dot} name={row.name} workers={row.workers} Item={Item} onStop={onStop} {...steering} />
            ),
          )}
        </ul>
      )}
      {subagents.length > 0 && (
        <ul aria-label="Helpers" className="mt-1.5 flex flex-col gap-0.5 border-t pt-1.5">
          {(rows.length > 0 || graph) && <li className="px-2.5 pt-1 text-muted-foreground">In the background</li>}
          {subagents.map((helper) => (
            <Subagent key={helper.id} helper={helper} />
          ))}
        </ul>
      )}
      {review?.visible && <ReviewLinks review={review} />}
      {!graph && plan.length > 0 && <TaskList plan={plan} open={!working} />}
      {previous.length > 0 && (
        <details className="mt-1 border-t pt-1">
          <summary className="cursor-pointer px-2.5 py-2 text-muted-foreground">Previous attempts · {previous.length}</summary>
          <ul aria-label="Previous attempts">
            {previous.map((worker) => (
              <Step key={worker.id} worker={worker} Item={Item} models={steering.models} onStop={() => onStop(worker.id)} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
});

/**
 * In a narrow window the card folds into a chip in the thread's header: one dot per row, and the
 * card drops down over the chat, so the chat keeps its width.
 */
export const WorkChip = memo(function WorkChip({ view, className, onOpen, bare = false, ...props }: CardProps & { className?: string; /** The header has two lines of names already. */ bare?: boolean; onOpen?(): void }) {
  const { dots, attention, progress, failed } = overview(view);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const { asked, review } = props;
  // Over a phone's whole width it comes from the bottom, so it does not cover half of a question.
  const [sheet] = useState(() => window.matchMedia?.("(pointer: coarse) and (max-width: 40rem)").matches ?? false);
  // What is opened from the sheet takes its place.
  if (sheet && open && review?.section) setOpen(false);
  const change = (next: boolean) => { setOpen(next); review?.setPopover(next); if (next) onOpen?.(); };
  const setPopover = review?.setPopover;
  useEffect(() => {
    // In a wide window the chip is hidden and the card at the side shows the worker.
    if (!asked || !trigger.current?.offsetWidth) return;
    setOpen(true);
    setPopover?.(true);
  }, [asked, setPopover]);
  const card = <WorkCard view={view} {...props} className={cn("overflow-y-auto bg-transparent shadow-none backdrop-blur-none dark:bg-transparent dark:shadow-none", sheet ? "max-h-[75dvh] w-full rounded-b-none pb-[max(0.75rem,env(safe-area-inset-bottom))] text-sm" : "max-h-[70vh]")} />;
  return (
    <>
    <Popover open={open && !sheet} onOpenChange={change}>
      <PopoverTrigger
        render={
          <Button
            ref={(node: HTMLButtonElement | null) => { trigger.current = node; if (review) review.chip.current = node; }}
            variant="ghost"
            size="xs"
            className={cn("shrink-0 gap-1.5 rounded-lg px-2 [&_svg]:size-4 text-muted-foreground motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95", className)}
            aria-label={dots.length ? `Details: Work overview, ${progress}${attention}` : "Details: Work overview"}
          />
        }
      >
        <IconLayoutSidebarRight className="size-4" aria-hidden />
        <span className={bare ? "@max-[34rem]:hidden" : "@max-[22rem]:hidden"} aria-hidden>Details</span>
        <span className="flex items-center gap-1 empty:hidden" aria-hidden>
          {attention && <IconAlertCircle className={failed ? "text-red-700 dark:text-red-300" : "text-amber-800 dark:text-amber-300"} />}
        </span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto gap-0 rounded-2xl p-0">
        {card}
      </PopoverContent>
    </Popover>
    {sheet && <Dialog open={open} onOpenChange={change}>
      <DialogContent className="inset-x-0 top-auto bottom-0 left-0 w-full translate-x-0 translate-y-0 overflow-hidden rounded-t-[1.25rem] border-t bg-popover text-popover-foreground shadow-xl">
        <DialogTitle className="sr-only">Work</DialogTitle>
        {card}
      </DialogContent>
    </Dialog>}
    </>
  );
});
