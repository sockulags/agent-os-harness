import { cn } from "@/lib/utils";
import { type UsageSource, useProviderUsage } from "./ProviderUsage";
import { FRESH_SECONDS, limitWords, NOTE, tightest } from "./QuotaNotice";

/** "Builder (Codex): move the check" says who first. The user reads what first. */
function parted(step: string): { what: string; who: string | null } {
  const match = /^([A-Z][\w-]*) \(([^)]+)\): (\S)([\s\S]*)$/.exec(step);
  return match ? { what: match[3]!.toUpperCase() + match[4]!, who: `${match[1]!} · ${match[2]!}` } : { what: step, who: null };
}

const providerIn = (step: string) => parted(step).who?.split(" · ")[1]?.toLowerCase() ?? null;

/** How little is left for the providers in a plan, by provider. A step can stop halfway when its own has almost nothing. */
export function usePlanLimits(steps: string[], source: UsageSource | undefined): ReadonlyMap<string, string> {
  const names = [...new Set(steps.flatMap((step) => providerIn(step) ?? []))];
  const { usage } = useProviderUsage(source, names, FRESH_SECONDS);
  const now = Math.floor(Date.now() / 1000);
  return new Map(names.flatMap((provider) => {
    const limit = tightest(usage.get(provider), now);
    return limit && limit.usedPercent >= NOTE ? [[provider, limitWords(provider, limit, now)]] : [];
  }));
}

/** Spec 71: a proposed plan's steps, numbered. What is said about a limit stands on the step's own line, so that a late answer moves nothing. */
export function PlanSteps({ steps, muted, source }: { steps: string[]; muted?: boolean; source?: UsageSource }) {
  const limits = usePlanLimits(steps, source);
  return (
    <ol className={cn("flex flex-col gap-1 text-sm", muted && "text-muted-foreground")} aria-label="Plan steps">
      {steps.map((step, index) => {
        const { what, who } = parted(step);
        const low = limits.get(providerIn(step) ?? "");
        return (
          <li key={index} className="flex gap-2.5">
            <span className="w-4 shrink-0 text-right text-xs leading-5 text-muted-foreground tabular-nums">{index + 1}.</span>
            <span className="min-w-0 flex-1 leading-5">{what}
              {who && <span className="block text-xs text-muted-foreground">{who}{low && <span className="text-amber-800 dark:text-amber-300" title={low}> · {low.replace(/^\S+ has /, "").replace(/ until .*/, "")}, may stop halfway</span>}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
