import { Button } from "@/components/ui/button";
import { cn, providerName } from "@/lib/utils";
import type { ProviderUsage } from "../contracts/ProviderUsage";
import type { UsageWindow } from "../contracts/UsageWindow";
import { moment, span, useProviderUsage, type UsageSource } from "./ProviderUsage";

/** The composer only needs a rough reading; asking starts the provider's own program. */
export const FRESH_SECONDS = 15 * 60;
export const NOTE = 80;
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

/** A minute after the last nearly used limit starts over. Unknown when one of them gives no time. */
export function roomAgain(usage: ProviderUsage | undefined, now: number): number | null {
  const full = (usage?.account?.windows ?? []).filter((window) => window.scope === null
    && (window.usedPercent ?? 0) >= WARN && (window.resetsAt === null || window.resetsAt > now));
  const times = full.flatMap((window) => window.resetsAt ?? []);
  return times.length && times.length === full.length ? Math.max(...times) + 60 : null;
}

export function limitWords(provider: string, { usedPercent, resetsAt }: UsageWindow & { usedPercent: number }, now: number): string {
  const left = Math.max(0, 100 - Math.round(usedPercent));
  return `${providerName(provider)} has ${left ? `${left} % left` : "reached its limit"}${resetsAt === null ? "" : left ? `, resets ${moment(resetsAt, now)}` : ` until ${moment(resetsAt, now)}`}`;
}

const leftWords = ({ usedPercent }: { usedPercent: number }) => usedPercent >= 100 ? "Limit reached" : `${Math.max(1, 100 - Math.round(usedPercent))} % left`;

/** What a provider has left, where it is chosen. Silent while there is plenty. */
export function ProviderLeft({ source, provider }: { source: UsageSource | undefined; provider: string }) {
  const { usage } = useProviderUsage(source, [provider], FRESH_SECONDS);
  const limit = tightest(usage.get(provider), Math.floor(Date.now() / 1000));
  return limit && limit.usedPercent >= NOTE ? <span className={cn("text-xs text-muted-foreground", limit.usedPercent >= WARN && "font-medium text-foreground")}>{leftWords(limit)}</span> : null;
}

interface Props {
  source: UsageSource | undefined;
  provider: string | null;
  /** The other providers that can take over now. */
  others: string[];
  onSwitch?(provider: string): void;
  /** Sends the draft once there is room again; `ready` when there is something to send. */
  later?: { ready: boolean; send(at: number): void };
}

/** How much is left of the chosen provider's limit: silent while there is plenty, a warning near the end. */
export function QuotaNotice({ source, provider, others, onSwitch, later }: Props) {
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
  const again = low && later ? roomAgain(usage.get(provider), now) : null;
  return (
    <div role="status" aria-label="Usage limit" className={cn("@container/quota flex min-w-0 flex-1 items-center gap-2", low && "text-foreground")}>
      <span className="line-clamp-2 min-w-0 flex-1" title={`${span(limit.minutes)} limit`}>
        <span className="hidden @max-[33rem]/quota:inline">{providerName(provider)}: {leftWords(limit)}</span>
        <span className="@max-[33rem]/quota:hidden">{again !== null && later?.ready ? limitWords(provider, { ...limit, resetsAt: null }, now) : limitWords(provider, limit, now)}</span>
      </span>
      {/* It comes last, so it stands on the side where it moves no button. */}
      {free && onSwitch && <Button type="button" size="xs" variant="outline" className="tap pointer-coarse:h-7!" onClick={() => onSwitch(free)}>Use {providerName(free)}</Button>}
      {again !== null && later?.ready && <Button type="button" size="xs" variant="outline" className="tap pointer-coarse:h-7!"
        title="The message waits in the thread. Harness has to stay open until then."
        onClick={() => later.send(again)}aria-label={`Send when it resets, ${moment(again, now)}`}>Send <span className="@max-[33rem]/quota:hidden">when it resets, </span>{moment(again, now)}</Button>}
    </div>
  );
}
