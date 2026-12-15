import { cn } from "@/lib/utils";

/** Spec 71: a proposed plan's steps, numbered. */
export function PlanSteps({ steps, muted }: { steps: string[]; muted?: boolean }) {
  return (
    <ol className={cn("flex flex-col gap-1 text-sm", muted && "text-muted-foreground")} aria-label="Plan steps">
      {steps.map((step, index) => (
        <li key={index} className="flex gap-2.5">
          <span className="w-4 shrink-0 text-right text-xs leading-5 text-muted-foreground tabular-nums">{index + 1}.</span>
          <span className="min-w-0 flex-1 leading-5">{step}</span>
        </li>
      ))}
    </ol>
  );
}
