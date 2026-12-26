import { IconChevronRight } from "@tabler/icons-react";
import { useEffect, useState } from "react";

import type { ModelTokens } from "../contracts/ModelTokens";
import type { TokenCount } from "../contracts/TokenCount";
import type { TokenSummary } from "../contracts/TokenSummary";
import { ErrorText, Panel } from "@/components/page";
import { localDays, tokens } from "@/lib/tokens";
import { cn, message, providerName } from "@/lib/utils";

/** Reading a week of counts is quick, and once a minute also follows midnight. */
const REFRESH_MS = 60_000;

/** Providers that never say how many tokens a turn used. */
const SILENT = new Set(["gemini"]);

export interface TokenSource {
  /** What Harness's own turns used since two moments, in milliseconds. */
  tokenUse?(today: number, week: number): Promise<TokenSummary>;
}

export interface TokenUse {
  /** Null until the first answer. The page does not wait for it. */
  summary: TokenSummary | null;
  error: string | null;
}

export function useTokenUse(source: TokenSource | undefined): TokenUse {
  const load = source?.tokenUse;
  const [use, setUse] = useState<TokenUse>({ summary: null, error: null });
  useEffect(() => {
    if (!load) return;
    let live = true;
    const read = () => {
      const { today, week } = localDays(new Date());
      load(today, week).then(
        (summary) => live && setUse({ summary, error: null }),
        (failure: unknown) => live && setUse((old) => ({ ...old, error: message(failure) })),
      );
    };
    read();
    const timer = window.setInterval(read, REFRESH_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [load]);
  return use;
}

/** The first answer has come, good or bad, or nobody is asked. */
export const settled = (use: TokenUse, source: TokenSource | undefined) => !source?.tokenUse || use.summary !== null || use.error !== null;

const EMPTY: TokenCount = { input: 0, output: 0, turns: 0, unreported: 0, unclear: 0 };

function sum(counts: TokenCount[]): TokenCount {
  return counts.reduce((all, one) => ({
    input: all.input + one.input,
    output: all.output + one.output,
    turns: all.turns + one.turns,
    unreported: all.unreported + one.unreported,
    unclear: all.unclear + one.unclear,
  }), EMPTY);
}

const counted = (count: TokenCount) => count.turns - count.unreported - count.unclear;
const EXACT = new Intl.NumberFormat("en-GB");

/** Turns without a number are never shown as zero tokens. */
function Amount({ count, className }: { count: TokenCount; className?: string }) {
  if (counted(count) === 0) {
    return <span className={cn("text-muted-foreground", className)}>{count.turns === 0 ? "None" : "Not counted"}</span>;
  }
  return (
    <span className={cn("inline-flex flex-col items-end @min-[32rem]:flex-row @min-[32rem]:gap-1", className)}
      title={`${EXACT.format(count.input)} in / ${EXACT.format(count.output)} out`}>
      <span className="whitespace-nowrap">{`${tokens(count.input)} in`}</span>{" "}
      <span className="hidden text-muted-foreground @min-[32rem]:inline" aria-hidden>/</span>
      <span className="whitespace-nowrap">{`${tokens(count.output)} out`}</span>
    </span>
  );
}

const turns = (count: number) => `${count} ${count === 1 ? "turn" : "turns"}`;

function gaps(week: TokenCount): string[] {
  const lines: string[] = [];
  if (week.unreported > 0) lines.push(`${turns(week.unreported)} came back without a token count.`);
  if (week.unclear > 0) lines.push(`${turns(week.unclear)} left out: this adapter does not make clear whether its numbers are for one turn.`);
  return lines;
}

function Row({ label, today, week, strong }: { label: string; today: TokenCount; week: TokenCount; strong?: boolean }) {
  return (
    <tr className={cn("align-top", strong && "font-medium")}>
      <th scope="row" className={cn("py-1 pr-3 text-left wrap-anywhere", !strong && "font-normal")}>{label}</th>
      <td className="py-1 pl-2 text-right"><Amount count={today} /></td>
      <td className="py-1 pl-2 text-right"><Amount count={week} /></td>
    </tr>
  );
}

function TokenTable({ name, models }: { name: string; models: ModelTokens[] }) {
  const today = sum(models.map((model) => model.today));
  const week = sum(models.map((model) => model.week));
  return (
    <>
      <table className="w-full table-fixed text-xs tabular-nums">
        <caption className="sr-only">{`Tokens Harness used with ${name}`}</caption>
        <thead className="text-muted-foreground">
          <tr>
            <th scope="col" className="py-1 pr-3 text-left font-normal">Model</th>
            <th scope="col" className="w-20 py-1 pl-2 text-right font-normal @min-[32rem]:w-36">Today</th>
            <th scope="col" className="w-20 py-1 pl-2 text-right font-normal @min-[32rem]:w-36">7 days</th>
          </tr>
        </thead>
        <tbody>
          {models.map((model) => <Row key={model.model ?? ""} label={model.model ?? "Model not reported"} today={model.today} week={model.week} />)}
          {models.length > 1 && <Row label="All models" today={today} week={week} strong />}
        </tbody>
      </table>
      {week.unreported + week.unclear > 0 && (
        <p className="text-xs text-muted-foreground" title={gaps(week).join(" ")}>{`${turns(week.unreported + week.unclear)} not counted`}</p>
      )}
    </>
  );
}

/** One provider's tokens per model, under its account limits. */
export function TokenBlock({ provider, use }: { provider: string; use: TokenUse }) {
  if (!use.summary) return null;
  const name = providerName(provider);
  const models = use.summary.providers.find((row) => row.provider === provider)?.models ?? [];
  const week = sum(models.map((model) => model.week));
  if (SILENT.has(provider) && counted(week) === 0 && week.unclear === 0) {
    return <p className="text-xs text-muted-foreground">{`${name} does not tell Harness how many tokens a turn uses, so there is nothing to count here.`}</p>;
  }
  if (models.length === 0) return <p className="text-xs text-muted-foreground">No finished turns in Harness in the last 7 days.</p>;
  return (
    <details className="group">
      <summary className="flex min-h-6 cursor-pointer list-none items-center gap-1 text-xs text-muted-foreground hover:text-foreground pointer-coarse:min-h-10 [&::-webkit-details-marker]:hidden">
        <IconChevronRight aria-hidden className="size-3.5 shrink-0 transition-transform group-open:rotate-90" />
        Tokens in the last 7 days
        <span className="ml-auto whitespace-nowrap text-foreground tabular-nums">{counted(week) === 0 ? "Not counted" : `${tokens(week.input)} in / ${tokens(week.output)} out`}</span>
      </summary>
      <div className="flex flex-col gap-1 pt-1"><TokenTable name={name} models={models} /></div>
    </details>
  );
}

interface PanelProps {
  use: TokenUse;
  /** Providers that show their tokens in a card of their own. */
  carded: string[];
  onOpenThread?(id: string): void;
}

/** The heaviest threads, and what the counts leave out. */
export function TokenPanel({ use, carded, onOpenThread }: PanelProps) {
  const { summary, error } = use;
  if (!summary && !error) return null;
  const loose = summary?.providers.filter((row) => !carded.includes(row.provider) && !(SILENT.has(row.provider) && counted(sum(row.models.map((model) => model.week))) === 0)) ?? [];
  return (
    <section aria-label="Token use">
      <Panel className="@container gap-3">
        <header className="flex flex-col gap-1">
          <h3 className="font-heading text-base font-semibold">Threads that used the most</h3>
          <p className="text-xs text-muted-foreground">
            Finished turns in the last 7 days, workers included. Cached input is not counted.
          </p>
        </header>
        {error && <ErrorText>{`Could not read token use. ${error}`}</ErrorText>}
        {summary && summary.threads.length === 0 && <p className="text-sm text-muted-foreground">No counted turns in the last 7 days.</p>}
        {summary && summary.threads.length > 0 && (
          <ol className="flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.05]" aria-label="Heaviest threads in the last 7 days">
            {summary.threads.map((thread) => (
              <li key={thread.id} className="flex items-center gap-3 py-1.5 text-sm">
                {thread.title !== null && onOpenThread ? (
                  <button type="button" title={thread.title} onClick={() => onOpenThread(thread.id)}
                    className="min-w-0 flex-1 truncate pointer-coarse:min-h-10 rounded-md text-left underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50">
                    {thread.title}
                  </button>
                ) : (
                  <span className={cn("min-w-0 flex-1 truncate", thread.title === null && "text-muted-foreground")}>
                    {thread.title ?? (thread.deleted ? "Deleted thread" : "Thread that cannot be read")}
                  </span>
                )}
                <Amount count={thread.week} className="shrink-0 text-xs tabular-nums" />
              </li>
            ))}
          </ol>
        )}
        {loose.map((row) => (
          <div key={row.provider} role="group" aria-label={`Tokens for ${providerName(row.provider)}`} className="flex flex-col gap-1">
            <h4 className="text-sm font-medium">{providerName(row.provider)}</h4>
            <TokenBlock provider={row.provider} use={use} />
          </div>
        ))}
        {summary && summary.skipped > 0 && (
          <p className="text-xs text-muted-foreground">{`${summary.skipped} damaged ${summary.skipped === 1 ? "line" : "lines"} could not be read.`}</p>
        )}
      </Panel>
    </section>
  );
}
