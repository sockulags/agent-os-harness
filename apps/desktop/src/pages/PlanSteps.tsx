import { Button } from "@/components/ui/button";
import { cn, providerName } from "@/lib/utils";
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

/** Spec 71: a proposed plan's steps, numbered. */
export function PlanSteps({ steps, muted }: { steps: string[]; muted?: boolean }) {
  return (
    <ol className={cn("flex flex-col gap-1 text-sm", muted && "text-muted-foreground")} aria-label="Plan steps">
      {steps.map((step, index) => {
        const { what, who } = parted(step);
        return (
          <li key={index} className="flex gap-2.5">
            <span className="w-4 shrink-0 text-right text-xs leading-5 text-muted-foreground">{index + 1}.</span>
            <span className="min-w-0 flex-1 leading-5">{what}
              {who && <span className="block text-xs text-muted-foreground">{who}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** The name of the fold with the agents: when one of them may not manage its steps, that. It comes late, so it takes no room of its own. */
export function PlanLimit({ steps, source }: { steps: string[]; source: UsageSource | undefined }) {
  const low = [...usePlanLimits(steps, source).values()][0];
  if (!low) return "Change agents";
  return <span className="text-foreground whitespace-nowrap" title={low}>{low.replace(/ until .*/, "")}<span className="max-sm:hidden">, </span><span className="max-sm:block max-sm:leading-4">may stop halfway</span></span>;
}

/** Asks for the plan again without the provider that has almost nothing left, when another one in it has room. */
export function SwapProvider({ steps, source, onChange }: { steps: string[]; source: UsageSource | undefined; onChange(text: string): void }) {
  const limits = usePlanLimits(steps, source);
  const names = [...new Set(steps.flatMap((step) => providerIn(step) ?? []))];
  const low = names.find((name) => limits.has(name));
  const free = names.find((name) => !limits.has(name));
  if (!low || !free) return null;
  const numbers = steps.flatMap((step, index) => providerIn(step) === low ? String(index + 1) : []);
  const which = `${numbers.length === 1 ? "step" : "steps"} ${new Intl.ListFormat("en").format(numbers)}`;
  return (
    <Button size="xs" variant="outline" className="shrink-0" title="Asks for the plan again with this change"
      onClick={() => onChange(`Use ${providerName(free)} for ${which}.`)}>Use {providerName(free)} {numbers.length > 2 ? "instead" : `for ${which}`}</Button>
  );
}
