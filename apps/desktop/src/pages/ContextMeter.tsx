import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn, providerName } from "@/lib/utils";
import type { ThreadView } from "../contracts/ThreadView";

/** Spec 71: 12k, 1.2M. */
function tokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (count >= 1000) return `${Math.round(count / 1000)}k`;
  return String(count);
}

/**
 * Spec 71: a small ring that fills as the main agent's context does. A click shows the numbers,
 * and Compact when no turn runs.
 */
export function ContextMeter({ view, onCompact }: { view: ThreadView; onCompact?: () => void }) {
  const share = view.context && view.context.size > 0 ? Math.min(1, view.context.used / view.context.size) : null;
  const radius = 6;
  const around = 2 * Math.PI * radius;
  const tone = share === null ? "text-muted-foreground/40" : share >= 0.85 ? "text-red-500" : share >= 0.6 ? "text-amber-500" : "text-primary";
  const busy = view.turnRunning || view.workers.some((worker) => worker.state === "running" || worker.state === "queued");
  const label = share === null ? "Context: not reported yet" : `Context ${Math.round(share * 100)}% full`;
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="ghost" size="icon-xs" className="rounded-full" aria-label={label} title={label} />}>
        <svg viewBox="0 0 16 16" className={cn("size-4 -rotate-90", tone)} aria-hidden>
          <circle cx="8" cy="8" r={radius} fill="none" stroke="currentColor" strokeOpacity={0.2} strokeWidth="2" strokeDasharray={share === null ? "2 2" : undefined} />
          {share !== null && (
            <circle cx="8" cy="8" r={radius} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray={`${share * around} ${around}`} />
          )}
        </svg>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-72 gap-2 rounded-2xl p-3 text-xs">
        <p className="font-medium">{share === null ? "Context" : `Context ${Math.round(share * 100)}% full`}</p>
        <p className="text-muted-foreground">
          {view.context
            ? `${tokens(view.context.used)} of ${tokens(view.context.size)} tokens in ${providerName(view.meta.provider)}'s session.`
            : `${providerName(view.meta.provider)} has not reported its context in this session yet.`}
        </p>
        <p className="text-muted-foreground">{`This thread so far: ${tokens(view.inputTokens)} in / ${tokens(view.outputTokens)} out.`}</p>
        {onCompact && (
          <div className="flex flex-col gap-1.5 border-t pt-2">
            <p className="text-muted-foreground">Compact starts a fresh session that reads the latest messages and the task list first. The run and its workers stay.</p>
            <Button size="xs" variant="outline" className="w-fit" disabled={busy} onClick={onCompact} title={busy ? "Wait until the turn and the workers are done" : undefined}>
              Compact
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
