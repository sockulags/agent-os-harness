import { Button } from "@/components/ui/button";
import { cn, providerName } from "@/lib/utils";
import type { ProviderUsage } from "../contracts/ProviderUsage";
import type { UsageWindow } from "../contracts/UsageWindow";
import { resets, span, useProviderUsage, type UsageSource } from "./ProviderUsage";

/** The composer only needs a rough reading; asking starts the provider's own program. */
const FRESH_SECONDS = 15 * 60;
const NOTE = 70;
const WARN = 90;

/** The fullest limit that counts for every model, unless its period has already started over. */
export function tightest(usage: ProviderUsage | undefined, now: number): (UsageWindow & { usedPercent: number }) | null {
  let found: (UsageWindow & { usedPercent: number }) | null = null;
  for (const window of usage?.account?.windows ?? []) {
    if (window.scope !== null || window.usedPercent === null || (window.resetsAt !== null && window.resetsAt <= now)) continue;
    if (!found || window.usedPercent > found.usedPercent) found = { ...window, usedPercent: window.usedPercent };
  }
  return found;
}

interface Props {
  source: UsageSource | undefined;
  provider: string | null;
  /** The other providers that can take over now. */
  others: string[];
  onSwitch?(provider: string): void;
}

/** How much is left of the chosen provider's limit: silent while there is plenty, a warning near the end. */
export function QuotaNotice({ source, provider, others, onSwitch }: Props) {
  const { usage } = useProviderUsage(source, provider ? [provider] : [], FRESH_SECONDS);
  const now = Math.floor(Date.now() / 1000);
  const limit = provider ? tightest(usage.get(provider), now) : null;
  const low = limit !== null && limit.usedPercent >= WARN;
  // The others are only asked once there is a reason to change.
  const rest = useProviderUsage(low && onSwitch ? source : undefined, low ? others : [], FRESH_SECONDS);
  if (!provider || !limit || limit.usedPercent < NOTE) return null;
  const free = low && onSwitch ? others.find((other) => {
    const known = rest.usage.get(other);
    return known !== undefined && (tightest(known, now)?.usedPercent ?? 0) < WARN;
  }) : undefined;
  const reset = resets(limit.resetsAt, now);
  const left = Math.max(0, 100 - Math.round(limit.usedPercent));
  return (
    <div role="status" aria-label="Usage limit" className={cn(
      "flex flex-wrap items-center gap-x-2 gap-y-1 px-3 text-xs text-muted-foreground",
      low && "rounded-xl border border-amber-500/30 bg-amber-500/10 py-1.5 text-amber-900 dark:text-amber-200",
    )}>
      <span className="min-w-0 flex-1">
        {left === 0 ? `${providerName(provider)} has reached its limit` : `${providerName(provider)} has ${left} % left`}
        {` (${span(limit.minutes).toLowerCase()})`}{reset && `. ${reset}`}
      </span>
      {free && onSwitch && <Button type="button" size="xs" variant="outline" onClick={() => onSwitch(free)}>Use {providerName(free)}</Button>}
    </div>
  );
}
