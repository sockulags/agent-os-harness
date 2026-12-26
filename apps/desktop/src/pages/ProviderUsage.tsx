import { plain } from "@/lib/plain";
import { useCallback, useEffect, useRef, useState } from "react";
import { IconRefresh } from "@tabler/icons-react";

import type { ProviderUsage } from "../contracts/ProviderUsage";
import type { UsageWindow } from "../contracts/UsageWindow";
import { Button } from "@/components/ui/button";
import { cn, providerName, message } from "@/lib/utils";

/** How old a reading may be before the page asks the provider again. */
const STALE_SECONDS = 5 * 60;

export interface UsageSource {
  /** What was read before. Answers at once. */
  providerUsage?(): Promise<ProviderUsage[]>;
  /** Asks one provider's account for its limits. Takes seconds. */
  refreshProviderUsage?(provider: string): Promise<ProviderUsage>;
}

export interface UsageState {
  usage: Map<string, ProviderUsage>;
  reading: Set<string>;
  /** What was read before has arrived, or could not be read. */
  loaded: boolean;
  refresh(provider: string): void;
}

/** Shows the last reading at once, then reads stale providers in the background every few minutes. */
export function useProviderUsage(api: UsageSource | undefined, providers: string[], freshFor = STALE_SECONDS): UsageState {
  const load = api?.providerUsage;
  const read = api?.refreshProviderUsage;
  const [usage, setUsage] = useState(() => new Map<string, ProviderUsage>());
  const [reading, setReading] = useState(() => new Set<string>());
  const [loaded, setLoaded] = useState(!load);
  const latest = useRef(usage);
  latest.current = usage;
  const busy = useRef(new Set<string>());
  const refresh = useCallback((provider: string) => {
    if (!read || busy.current.has(provider)) return;
    busy.current.add(provider);
    setReading(new Set(busy.current));
    read(provider).then(
      (fresh) => setUsage((old) => new Map(old).set(provider, fresh)),
      (failure: unknown) => setUsage((old) => {
        const before = old.get(provider);
        return new Map(old).set(provider, { provider, supported: before?.supported ?? true, account: before?.account ?? null, problem: message(failure), readAt: Math.floor(Date.now() / 1000) });
      }),
    ).finally(() => {
      busy.current.delete(provider);
      setReading(new Set(busy.current));
    });
  }, [read]);
  const key = providers.join(" ");
  useEffect(() => {
    if (!load) return;
    let live = true;
    const stale = () => {
      const now = Date.now() / 1000;
      for (const provider of key.split(" ").filter(Boolean)) {
        const known = latest.current.get(provider);
        if (!known || now - known.readAt >= freshFor) refresh(provider);
      }
    };
    load().then((rows) => {
      if (!live) return;
      setUsage((old) => {
        const next = new Map(old);
        for (const row of rows) if (!next.has(row.provider)) next.set(row.provider, row);
        latest.current = next;
        return next;
      });
      setLoaded(true);
      stale();
    }, () => {
      setLoaded(true);
      stale();
    });
    const timer = window.setInterval(stale, freshFor * 1000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [load, key, refresh, freshFor]);
  return { usage, reading, loaded, refresh };
}

export function span(minutes: number): string {
  if (minutes === 0) return "Limit";
  if (minutes === 10080) return "Weekly";
  if (minutes === 1440) return "Daily";
  if (minutes % 60 === 0) return `${minutes / 60}-hour`;
  return `${minutes}-minute`;
}

const CLOCK = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const DAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" });

/** The time of day, with the weekday when it is not soon. */
export function moment(at: number, now: number): string {
  return (at - now < 20 * 3600 ? CLOCK : DAY).format(new Date(at * 1000));
}

export function resets(at: number | null, now: number): string | null {
  return at === null ? null : `Resets ${moment(at, now)}`;
}

export function ago(at: number, now: number): string {
  const seconds = Math.max(0, now - at);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86400)} d ago`;
}

/** Red only when it is used up, since nothing has failed before that. */
function fill(percent: number): string {
  if (percent >= 100) return "bg-destructive";
  return percent >= 90 ? "bg-foreground/70" : "bg-teal-600 dark:bg-teal-400";
}

function Meter({ window: w, now }: { window: UsageWindow; now: number }) {
  const label = w.scope ? `${w.scope} ${span(w.minutes).toLowerCase()}` : span(w.minutes);
  const used = w.usedPercent;
  const reset = resets(w.resetsAt, now);
  return (
    <li className="grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)_4.5rem] items-center gap-x-3 text-xs @min-[32rem]:grid-cols-[6.5rem_minmax(0,1fr)_4.5rem_7rem]" aria-label={`${label} limit`}>
      <span className="truncate" title={label}>{w.minutes ? `${label} limit` : label}</span>
      <div className="h-1.5 overflow-hidden rounded-full bg-foreground/10" role="meter" aria-label={`${label} left`}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={used === null ? undefined : Math.max(0, 100 - used)}>
        {used !== null && <div className={cn("h-full rounded-full", fill(used))} style={{ width: `${Math.max(1, 100 - used)}%` }} />}
      </div>
      <span className={cn("text-right", used !== null && used >= 90 && "font-semibold", used !== null && used >= 100 && "text-destructive")}>{used === null ? "Unknown" : `${Math.max(0, 100 - Math.round(used))} % left`}</span>
      {reset && <span className="col-start-2 col-end-4 text-muted-foreground @min-[32rem]:col-auto">{reset}</span>}
    </li>
  );
}

/** The height of two limits and the line under them, with the reset times beside or below the bars. */
const ROOM = "min-h-26 @min-[32rem]:min-h-17";

function WaitingLimits({ name }: { name: string }) {
  return (
    <div className={cn("flex flex-col justify-around", ROOM)} role="group" aria-label={`Usage for ${name}`}>
      {[0, 1].map((row) => <div key={row} className="h-1.5 rounded-full bg-foreground/5" aria-hidden />)}
    </div>
  );
}

function extras(usage: ProviderUsage): string[] {
  const account = usage.account;
  if (!account) return [];
  const lines: string[] = [];
  if (account.creditBalance !== null) lines.push(`${account.creditBalance} credits left`);
  if (account.creditsUsed !== null) lines.push(`${account.creditsUsed} credits of extra usage spent`);
  if (account.extraSpend) lines.push(`${account.extraSpend.currency} ${account.extraSpend.amount} of extra usage spent`);
  if (account.billed) lines.push(`Billed ${account.billed.currency} ${account.billed.amount}`);
  return lines;
}

export function planName(plan: string | null | undefined): string | null {
  if (!plan) return null;
  return plan.charAt(0).toUpperCase() + plan.slice(1);
}

/** Spec 65: the provider's own account limits, as its last reading said. */
export function UsageBlock({ provider, state }: { provider: string; state: UsageState }) {
  const [all, setAll] = useState(false);
  const usage = state.usage.get(provider);
  const reading = state.reading.has(provider);
  const now = Math.floor(Date.now() / 1000);
  const lines = usage ? extras(usage) : [];
  const windows = usage?.account?.windows ?? [];
  const main = windows.filter((w) => w.scope === null);
  const scoped = windows.filter((w) => w.scope !== null);
  const shown = all ? windows : main.length ? main : scoped.slice(0, 2);
  const hidden = windows.length - shown.length;
  const name = providerName(provider);
  // The first reading takes seconds. Two limits and a line keep its place, so the page below stays still.
  const [first] = useState(!usage);
  if (!usage && reading) return <WaitingLimits name={name} />;
  if (usage && !usage.supported) {
    return <p className={cn("text-xs text-muted-foreground", first && ROOM)}>{`${name} does not report account usage to Harness.`}</p>;
  }
  return (
    <div className={cn("flex flex-col gap-2", first && ROOM)} role="group" aria-label={`Usage for ${name}`}>
      {shown.length > 0 && (
        <ul className="flex flex-col gap-2">
          {shown.map((w, index) => <Meter key={`${w.scope}-${w.minutes}-${index}`} window={w} now={now} />)}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground empty:hidden">
        {lines.map((line) => <span key={line}>{line}</span>)}
        {hidden > 0 && (
          <button type="button" className="tap underline underline-offset-2 hover:text-foreground" onClick={() => setAll(true)}>
            {`Show ${hidden} more ${hidden === 1 ? "limit" : "limits"}`}
          </button>
        )}
        {usage?.problem && <span>{usage.account ? `Last reading failed. ${plain(usage.problem)}` : plain(usage.problem)}</span>}
        {!usage && !reading && <span>No usage read yet.</span>}
      </div>
    </div>
  );
}

/** How old the limits are, and the button that reads them again. */
export function UsageAge({ provider, state }: { provider: string; state: UsageState }) {
  const usage = state.usage.get(provider);
  const reading = state.reading.has(provider);
  if (usage && !usage.supported) return null;
  const age = usage?.account && `Limits updated ${ago(usage.account.checkedAt, Math.floor(Date.now() / 1000))}`;
  return (
    <span className="flex items-center gap-1 tabular-nums" aria-live="polite">
      <span key={String(reading)}>{reading ? "Reading usage…" : age}</span>
      <Button variant="ghost" size="icon-xs" aria-label={`Read usage for ${providerName(provider)}`} disabled={reading} onClick={() => state.refresh(provider)}>
        <IconRefresh className={cn(reading && "animate-spin")} />
      </Button>
    </span>
  );
}
