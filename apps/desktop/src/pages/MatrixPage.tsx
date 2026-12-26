import { useMemo, useState, type ReactNode } from "react";
import { IconAlertTriangle, IconChevronDown, IconPlayerPlay, IconRefresh } from "@tabler/icons-react";

import { progressWords } from "./checkWords";
import { GeminiAccount, type GeminiLogin } from "./GeminiAccount";
import { MissingProvider, isMissing } from "./MissingProvider";
import { AllChecks, PROVIDER_LABEL, Problems, VersionRow, versionNeedsUser } from "./ProviderHealth";
import { ProviderModels } from "./ProviderPickers";
import { UsageAge, UsageBlock, planName, useProviderUsage, type UsageSource, type UsageState } from "./ProviderUsage";
import { settled, TokenBlock, TokenPanel, useTokenUse, type TokenSource, type TokenUse } from "./TokenUse";
import type { ProviderVersion } from "../contracts/ProviderVersion";
import type { VersionAction } from "../contracts/VersionAction";
import type { CapabilityMatrix } from "../contracts/CapabilityMatrix";
import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { ProviderReport } from "../contracts/ProviderReport";

import { ErrorText, Page, Panel } from "@/components/page";
import { Button } from "@/components/ui/button";
import { problemsIn } from "./checkWords";
import { day } from "@/lib/day";
import { cn, providerName } from "@/lib/utils";

export type Loaded =
  | { state: "loading" }
  | { state: "ready"; matrix: CapabilityMatrix | null }
  | { state: "error"; message: string };

type Tone = "good" | "warn" | "bad";

const DOT = {
  good: "bg-emerald-500",
  bad: "bg-destructive",
};

function Status({ label, tone }: { label: string; tone: Tone }) {
  return (
    <span className={cn("flex shrink-0 items-center gap-1.5 text-xs", tone === "bad" ? "font-medium text-red-700 dark:text-red-300" : "text-muted-foreground")}>
      {tone === "warn" ? <IconAlertTriangle className="size-3.5 text-foreground" aria-hidden /> : <span className={cn("size-1.5 rounded-full", DOT[tone])} aria-hidden />}
      {label}
    </span>
  );
}

/** The technical details, folded away under the provider's main facts. */
function Fold({ summary, open, onToggle }: { summary: string; open: boolean; onToggle(): void }) {
  return (
    <button type="button" aria-expanded={open} onClick={onToggle}
      className="-ml-1.5 flex min-w-0 pointer-coarse:min-h-10 items-center gap-1 rounded-lg px-1.5 py-1 transition-colors hover:bg-foreground/5 hover:text-foreground">
      <IconChevronDown className={cn("size-3 shrink-0 transition-transform", !open && "-rotate-90")} aria-hidden />
      <span className="truncate">{summary}</span>
    </button>
  );
}

interface ProviderProps {
  report: ProviderReport;
  choice: MainAgentChoice | undefined;
  version: ProviderVersion | undefined;
  usage: UsageState;
  tokens: TokenUse;
  probe: ProbeRun;
  versionBusy: boolean;
  onProbe(): void;
  onSave(key: string, value: string): void;
  onVersion?(provider: string | null, action: VersionAction): void;
  onGeminiAccount?: GeminiLogin;
  onRunning?(): void;
}

/** Spec 65: one provider in one group. Status, problems, limits and models show; checks and the adapter fold away. */
function Provider({ report, choice, version, usage, tokens, probe, versionBusy, onProbe, onSave, onVersion, onGeminiAccount, onRunning }: ProviderProps) {
  const [open, setOpen] = useState(false);
  const limited = report.status === "ready" && (!report.gateMode || choice?.available === false ||
    report.checks.some((check) => check.status === "fail" || check.status === "error"));
  // Harness starts nothing with a provider it cannot hold back.
  const refused = report.status === "ready" && (!report.gateMode || choice?.available === false);
  const tone: Tone = report.status === "error" || refused ? "bad" : report.status === "ready" && !limited ? "good" : "warn";
  const mine = probe.running && probe.provider === report.provider;
  const name = providerName(report.provider);
  const plan = planName(usage.usage.get(report.provider)?.account?.plan);
  const failed = Boolean(usage.usage.get(report.provider)?.problem);
  const urgent = versionNeedsUser(version);
  const details = report.checks.length > 0 || Boolean(version);
  const ready = report.status === "ready";
  const troubled = problemsIn(report).length > 0;
  const test = (
    <Button variant="outline" size="sm" className={cn("w-fit shrink-0", tone !== "good" && !troubled && "@min-[28rem]:ml-auto")} disabled={probe.running} onClick={onProbe} title="Sends a short prompt and uses a little of your usage" aria-label={`Test ${name}`}>
      <IconPlayerPlay data-icon="inline-start" />
      {mine ? "Testing…" : troubled ? "Test again" : "Test connection"}
    </Button>
  );
  return (
    <section aria-label={name}>
      <Panel className="@container gap-3">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h3 className="shrink-0 font-heading text-base font-semibold">{name}</h3>
          <Status label={refused ? "Blocked for safety" : limited ? `Works · ${problemsIn(report).length > 1 ? `${problemsIn(report).length} problems` : "1 problem"}` : PROVIDER_LABEL[report.status]} tone={tone} />
          {plan && !refused && <span className="min-w-0 truncate text-xs text-muted-foreground">{`${plan} plan`}</span>}
          {/* A provider that works needs no test in sight. */}
          {(tone !== "good" && !troubled || mine) && test}
        </header>
        {report.provider === "gemini" && onGeminiAccount && (
          <GeminiAccount run={onGeminiAccount} disabled={probe.running} agent={report.agent} />
        )}
        {ready && !refused && <UsageBlock provider={report.provider} state={usage} />}
        {mine ? (
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {progressWords(probe.lines)}
          </p>
        ) : (
          <Problems report={report} onRunning={onRunning} test={tone !== "good" && test} />
        )}
        {!mine && probe.error && probe.provider === report.provider && <ErrorText>{probe.error}</ErrorText>}
        {urgent && version && onVersion && <VersionRow version={version} busy={versionBusy} onChange={onVersion} />}
        {/* The models show whenever the probe saw some, even if the provider cannot lead a thread. */}
        {choice && !refused && <ProviderModels choice={choice} onSave={onSave} />}
        {(details || ready) && (
          <div className="-mb-1 flex flex-wrap items-center justify-between gap-x-3 text-xs text-muted-foreground">
            <Fold summary="Details" open={open} onToggle={() => setOpen(!open)} />
            {/* A reading that failed can be tried again without opening anything. */}
            {ready && (open || failed) && <UsageAge provider={report.provider} state={usage} />}
          </div>
        )}
        {open && (
          <div className="flex flex-col gap-3">
            {choice && refused && <ProviderModels choice={choice} onSave={onSave} />}
            {ready && <TokenBlock provider={report.provider} use={tokens} />}
            {!urgent && version && onVersion && <VersionRow version={version} busy={versionBusy} onChange={onVersion} />}
            {report.checks.length > 0 && <AllChecks report={report} />}
            {tone === "good" && !mine && test}
          </div>
        )}
      </Panel>
    </section>
  );
}

export interface ProbeRun {
  running: boolean;
  /** The provider being probed, or null for all of them. */
  provider: string | null;
  lines: string[];
  error: string | null;
}

interface Props {
  onGeminiAccount?: GeminiLogin;
  versions?: ProviderVersion[];
  onVersion?(provider: string | null, action: VersionAction): void;
  loaded: Loaded;
  probe: ProbeRun;
  /** Probes one provider, or all of them with null. */
  onRunProbe(provider: string | null): void;
  /** What the pickers offer per provider (spec 63). */
  choices?: MainAgentChoice[];
  /** Saves a picker setting; `value` is JSON. */
  onPicker?(key: string, value: string): void;
  /** Where the account limits and token counts come from. Without it the page shows none. */
  usage?: UsageSource & TokenSource;
  onOpenThread?(id: string): void;
  /** Opens the page with the agents that run now. */
  onRunning?(): void;
  /** The picker choices and adapter versions have arrived. */
  known?: boolean;
}

type Actioned = Pick<Props, "probe" | "onRunProbe" | "versions" | "onVersion"> & { tested?: string };

function Actions({ probe, onRunProbe, versions, onVersion, tested }: Actioned) {
  const all = probe.running && probe.provider === null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" disabled={probe.running} onClick={() => onRunProbe(null)} title="Sends a short prompt to each provider and uses a little of your usage">
          <IconPlayerPlay data-icon="inline-start" />
          {all ? "Testing…" : "Test all"}
        </Button>
        {onVersion && versions && versions.length > 0 && (
          <Button variant="outline" size="sm" disabled={probe.running} onClick={() => onVersion(null, "sync")}>
            <IconRefresh data-icon="inline-start" />
            Sync all adapters
          </Button>
        )}
        {/* Beside the buttons, so a check that starts by itself does not push the page down. */}
        <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground" aria-live="polite">{all ? progressWords(probe.lines) : tested && `Tested ${day(tested)}`}</p>
      </div>
      {probe.error && probe.provider === null && <ErrorText>{probe.error}</ErrorText>}
    </div>
  );
}

function Frame({ children, ...actions }: Actioned & { children: ReactNode }) {
  return (
    <Page title="Providers">
      {/* What is wrong with a provider comes before what can be done with all of them. */}
      {actions.tested ? <>{children}<Actions {...actions} /></> : <><Actions {...actions} />{children}</>}
    </Page>
  );
}

export function MatrixPage({ loaded, probe, onRunProbe, choices = [], onPicker = () => undefined, versions = [], onVersion, onGeminiAccount, usage, onOpenThread, onRunning, known = true }: Props) {
  const matrix = loaded.state === "ready" ? loaded.matrix : null;
  const ready = useMemo(() => (matrix?.providers ?? []).filter((p) => p.status === "ready").map((p) => p.provider), [matrix]);
  const state = useProviderUsage(usage, ready);
  const tokens = useTokenUse(usage);
  const actions = { probe, onRunProbe, versions, onVersion };
  // Everything read from disk arrives before the page is drawn; only the accounts answer slowly.
  if (loaded.state === "loading" || !known || !state.loaded || !settled(tokens, usage)) return null;
  const orphans = onVersion ? versions.filter((v) => !matrix?.providers.some((p) => p.provider === v.provider)) : [];
  const loose = orphans.length > 0 && onVersion && (
    <Panel className="gap-3" aria-label="Adapters not tested">
      {orphans.map((v) => (
        <div key={v.provider} className="flex flex-col gap-1">
          <strong className="text-sm">{providerName(v.provider)}</strong>
          <VersionRow version={v} busy={probe.running} onChange={onVersion} />
        </div>
      ))}
    </Panel>
  );
  const tokenPanel = <TokenPanel use={tokens} carded={ready} onOpenThread={onOpenThread} />;
  if (loaded.state === "error") {
    return (
      <Frame {...actions}>
        <p className="text-sm text-muted-foreground">Could not read the last test: {loaded.message}</p>
        {loose}
        {tokenPanel}
      </Frame>
    );
  }
  const setup = onGeminiAccount && !matrix?.providers.some((p) => p.provider === "gemini") && (
    <Panel className="gap-3">
      <header className="flex items-center justify-between">
        <h3 className="font-heading text-base font-semibold">Gemini</h3>
        <Button size="sm" variant="ghost" disabled={probe.running} onClick={() => onRunProbe("gemini")}>Test Gemini</Button>
      </header>
      <GeminiAccount run={onGeminiAccount} disabled={probe.running} />
    </Panel>
  );
  if (!matrix || matrix.providers.length === 0) {
    return (
      <Frame {...actions}>
        {setup}
        <Panel>
          <p className="text-sm text-muted-foreground">Not tested yet. Test all sends each provider a short prompt, which uses a little of your usage.</p>
        </Panel>
        {loose}
        {tokenPanel}
      </Frame>
    );
  }
  const versionOf = (report: ProviderReport) => versions.find((v) => v.provider === report.provider);
  // What does not work comes first.
  const trouble = (report: ProviderReport) => report.status !== "ready" || !report.gateMode || choices.find((choice) => choice.provider === report.provider)?.available === false;
  const ordered = [...matrix.providers].sort((a, b) => Number(trouble(b)) - Number(trouble(a)));
  const missing = matrix.providers.filter((report) => isMissing(report, versionOf(report)));
  return (
    <Frame {...actions} tested={matrix.date}>
      {setup}
      {ordered.filter((report) => !missing.includes(report)).map((report) => (
        <Provider onRunning={onRunning}
          key={report.provider}
          onGeminiAccount={onGeminiAccount}
          report={report}
          choice={choices.find((choice) => choice.provider === report.provider)}
          version={versionOf(report)}
          usage={state}
          tokens={tokens}
          probe={probe}
          versionBusy={probe.running}
          onProbe={() => onRunProbe(report.provider)}
          onSave={onPicker}
          onVersion={onVersion}
        />
      ))}
      {missing.map((report) => (
        <MissingProvider key={report.provider} report={report} probe={probe} onProbe={() => onRunProbe(report.provider)} />
      ))}
      {loose}
      {tokenPanel}
    </Frame>
  );
}
