import type { ThreadView } from "@/contracts/ThreadView";
import { plain } from "@/components/thread-status";
import { overview } from "./work-status";

/** Keep the current task visible when the details panel is closed. */
export function StepSummary({ view }: { view: ThreadView }) {
  const { dots, current, progress, attention } = overview(view);
  const step = current ?? (!dots.length && view.turnRunning && view.now ? plain(view.now) : null);
  if (!step && !attention && (!dots.length || dots.every(dot => dot === "done"))) return null;
  const summary = [dots.length ? progress + attention : null, step].filter(Boolean).join(" · ");
  if (!summary) return null;
  return (
    <div className="flex h-8 shrink-0 items-center gap-2 border-b border-foreground/10 bg-primary/5 px-4 text-sm">
      <span className="size-2 shrink-0 rounded-full bg-primary" aria-hidden />
      <span className="truncate" title={summary}>{summary}</span>
    </div>
  );
}
