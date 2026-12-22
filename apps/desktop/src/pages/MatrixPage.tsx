import { useMemo, useState, type ReactNode } from "react";
import { IconChevronDown, IconPlayerPlay, IconRefresh } from "@tabler/icons-react";

import { GeminiAccount, type GeminiLogin } from "./GeminiAccount";
import { AllChecks, PROVIDER_LABEL, Problems, VersionRow, versionNeedsUser } from "./ProviderHealth";
import { ProviderPickers, pickerSummary } from "./ProviderPickers";
import { UsageBlock, planName, useProviderUsage, type UsageSource, type UsageState } from "./ProviderUsage";
import type { ProviderVersion } from "../contracts/ProviderVersion";
import type { VersionAction } from "../contracts/VersionAction";
import type { CapabilityMatrix } from "../contracts/CapabilityMatrix";
import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { ProviderReport } from "../contracts/ProviderReport";

import { ErrorText, Page, Panel } from "@/components/page";
import { Button } from "@/components/ui/button";
import { cn, providerName } from "@/lib/utils";

export type Loaded =
  | { state: "loading" }
  | { state: "ready"; matrix: CapabilityMatrix | null }
  | { state: "error"; message: string };

type Tone = "good" | "warn" | "bad";

const DOT: Record<Tone, string> = {
  good: "bg-emerald-500",
  warn: "bg-amber-500",
  bad: "bg-destructive",
};

function Status({ label, tone }: { label: string; tone: Tone }) {
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className={cn("size-1.5 rounded-full", DOT[tone])} aria-hidden />
      {label}
    </span>
  );
}

/** A fold under the provider's main facts; only one is open at a time. */
function Fold({ label, summary, open, onToggle }: { label: string; summary: string | null; open: boolean; onToggle(): void }) {
  return (
    <button type="button" aria-expanded={open} onClick={onToggle}
      className="flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1 text-xs transition-colors hover:bg-foreground/5 aria-expanded:bg-foreground/5">
      <IconChevronDown className={cn("size-3.5 shrink-0 transition-transform", !open && "-rotate-90")} aria-hidden />
      <span className="font-medium">{label}</span>
      {summary && <span className="truncate text-muted-foreground">{summary}</span>}
    </button>
  );
}

interface ProviderProps {
  report: ProviderReport;
  choice: MainAgentChoice | undefined;
  version: ProviderVersion | undefined;
  usage: UsageState;
  probe: ProbeRun;
  versionBusy: boolean;
  onProbe(): void;
  onSave(key: string, value: string): void;
  onVersion?(provider: string | null, action: VersionAction): void;
  onGeminiAccount?: GeminiLogin;
}

/** Spec 65: one provider in one group. Status, limits and problems show; settings and checks fold away. */
function Provider({ report, choice, version, usage, probe, versionBusy, onProbe, onSave, onVersion, onGeminiAccount }: ProviderProps) {
  const [open, setOpen] = useState<"settings" | "health" | null>(null);
  const limited = report.status === "ready" && (!report.gateMode || choice?.available === false ||
    report.checks.some((check) => check.status === "fail" || check.status === "error"));
  const tone: Tone = report.status === "error" || limited ? (limited ? "warn" : "bad") : report.status === "ready" ? "good" : "warn";
  const mine = probe.running && (probe.provider === report.provider || probe.provider === null);
  const name = providerName(report.provider);
  const plan = planName(usage.usage.get(report.provider)?.account?.plan);
  const summary = pickerSummary(choice);
  const urgent = versionNeedsUser(version);
  const toggle = (fold: "settings" | "health") => setOpen((now) => (now === fold ? null : fold));
  const checks = report.checks.length ? `${report.checks.length} checks` : null;
  const adapter = version?.active ? `adapter ${version.active}` : null;
  return (
    <section aria-label={name}>
      <Panel className="@container gap-3">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="font-heading text-base font-semibold">{name}</h3>
          <Status label={limited ? "Limited" : PROVIDER_LABEL[report.status]} tone={tone} />
          {plan && <span className="text-xs text-muted-foreground">{`${plan} plan`}</span>}
          <Button variant="ghost" size="sm" className="ml-auto" disabled={probe.running} onClick={onProbe} title="Sends a short prompt and uses a little quota" aria-label={`Test ${name}`}>
            <IconPlayerPlay data-icon="inline-start" />
            {mine ? "Testing…" : "Test connection"}
          </Button>
        </header>
        {report.provider === "gemini" && onGeminiAccount && (
          <GeminiAccount run={onGeminiAccount} disabled={probe.running} agent={report.agent} />
        )}
        {mine ? (
          <p className="font-mono text-xs text-muted-foreground" aria-live="polite">
            {probe.lines.at(-1) ?? "Starting…"}
          </p>
        ) : (
          <Problems report={report} />
        )}
        {!mine && probe.error && probe.provider === report.provider && <ErrorText>{probe.error}</ErrorText>}
        {report.status === "ready" && <UsageBlock provider={report.provider} state={usage} />}
        {urgent && version && onVersion && <VersionRow version={version} busy={versionBusy} onChange={onVersion} />}
        {(summary || checks || version) && (
          <div className="-mx-2 -mb-1 flex flex-wrap gap-1 border-t border-black/[0.06] pt-2 dark:border-white/[0.06]">
            {/* Lucas: the models show whenever the probe saw some, even if the provider cannot lead a thread. */}
            {summary && <Fold label="Models and reasoning" summary={summary} open={open === "settings"} onToggle={() => toggle("settings")} />}
            {(checks || version) && (
              <Fold label="Checks and adapter" summary={[checks, adapter].filter(Boolean).join(" · ") || null}
                open={open === "health"} onToggle={() => toggle("health")} />
            )}
          </div>
        )}
        {open === "settings" && choice && <ProviderPickers choice={choice} onSave={onSave} />}
        {open === "health" && (
          <div className="flex flex-col gap-3">
            {!urgent && version && onVersion && <VersionRow version={version} busy={versionBusy} onChange={onVersion} />}
            {report.checks.length > 0 && <AllChecks report={report} />}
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
  /** Where the account limits come from. Without it the page shows none. */
  usage?: UsageSource;
}

function Actions({ probe, onRunProbe, versions, onVersion }: Pick<Props, "probe" | "onRunProbe" | "versions" | "onVersion">) {
  const all = probe.running && probe.provider === null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={probe.running} onClick={() => onRunProbe(null)}>
          <IconPlayerPlay data-icon="inline-start" />
          {all ? "Testing…" : "Test all"}
        </Button>
        {onVersion && versions && versions.length > 0 && (
          <Button variant="outline" size="sm" disabled={probe.running} onClick={() => onVersion(null, "sync")}>
            <IconRefresh data-icon="inline-start" />
            Sync all adapters
          </Button>
        )}
      </div>
      {all && (
        <p className="font-mono text-xs text-muted-foreground" aria-live="polite">
          {probe.lines.at(-1) ?? "Starting…"}
        </p>
      )}
      {probe.error && probe.provider === null && <ErrorText>{probe.error}</ErrorText>}
    </div>
  );
}

function Frame({ description, children, ...actions }: Pick<Props, "probe" | "onRunProbe" | "versions" | "onVersion"> & { description?: ReactNode; children: ReactNode }) {
  return (
    <Page title="Providers" description={description}>
      <Actions {...actions} />
      {children}
    </Page>
  );
}

export function MatrixPage({ loaded, probe, onRunProbe, choices = [], onPicker = () => undefined, versions = [], onVersion, onGeminiAccount, usage }: Props) {
  const matrix = loaded.state === "ready" ? loaded.matrix : null;
  const ready = useMemo(() => (matrix?.providers ?? []).filter((p) => p.status === "ready").map((p) => p.provider), [matrix]);
  const state = useProviderUsage(usage, ready);
  const actions = { probe, onRunProbe, versions, onVersion };
  if (loaded.state === "loading") return null;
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
  if (loaded.state === "error") {
    return (
      <Frame {...actions}>
        <p className="text-sm text-muted-foreground">Could not read the last test: {loaded.message}</p>
        {loose}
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
          <p className="text-sm text-muted-foreground">Not tested yet. Test all sends each provider a short prompt, which uses a little quota.</p>
        </Panel>
        {loose}
      </Frame>
    );
  }
  return (
    <Frame {...actions} description={`Last tested ${matrix.date}. A test sends a short prompt and uses a little quota.`}>
      {setup}
      {matrix.providers.map((report) => (
        <Provider
          key={report.provider}
          onGeminiAccount={onGeminiAccount}
          report={report}
          choice={choices.find((choice) => choice.provider === report.provider)}
          version={versions.find((v) => v.provider === report.provider)}
          usage={state}
          probe={probe}
          versionBusy={probe.running}
          onProbe={() => onRunProbe(report.provider)}
          onSave={onPicker}
          onVersion={onVersion}
        />
      ))}
      {loose}
    </Frame>
  );
}
