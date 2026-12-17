import { GeminiAccount, type GeminiLogin } from "./GeminiAccount";
import type { ProviderVersion } from "../contracts/ProviderVersion";
import type { VersionAction } from "../contracts/VersionAction";
import type { CapabilityMatrix } from "../contracts/CapabilityMatrix";
import type { CheckStatus } from "../contracts/CheckStatus";
import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { ProviderReport } from "../contracts/ProviderReport";
import type { ProviderStatus } from "../contracts/ProviderStatus";
import { IconPlayerPlay } from "@tabler/icons-react";

import { ErrorText, Page, Panel } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn, providerName } from "@/lib/utils";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type Loaded =
  | { state: "loading" }
  | { state: "ready"; matrix: CapabilityMatrix | null }
  | { state: "error"; message: string };

const STATUS_LABEL: Record<CheckStatus, string> = {
  pass: "Works",
  fail: "Broken",
  unsupported: "Not offered",
  error: "Error",
  notReached: "Not reached",
};

const PROVIDER_LABEL: Record<ProviderStatus, string> = {
  ready: "Ready",
  notInstalled: "Not installed",
  notSignedIn: "Not signed in",
  error: "Error",
};

const STATUS_CLASS: Record<CheckStatus, string> = {
  pass: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  fail: "bg-destructive/10 text-destructive",
  unsupported: "bg-muted text-muted-foreground",
  error: "bg-destructive/10 text-destructive",
  notReached: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
};

function Status({ status }: { status: CheckStatus }) {
  return <Badge className={STATUS_CLASS[status]}>{STATUS_LABEL[status]}</Badge>;
}

/** Spec 63: the models a provider's pickers offer, set here once instead of picked from in every thread. */
function PickerModels({ choice, onSave }: { choice: MainAgentChoice; onSave(key: string, value: string): void }) {
  if (choice.allModels.length === 0) return null;
  const kept = new Set(choice.models.map((model) => model.id));
  const toggle = (id: string) => {
    const next = choice.allModels.map((model) => model.id).filter((model) => (model === id ? !kept.has(id) : kept.has(model)));
    if (next.length === 0) return;
    // Every model kept is the same as no list, which also keeps models a later probe finds.
    const value = next.length === choice.allModels.length ? [] : next;
    onSave(`pickers.${choice.provider}.models`, JSON.stringify(value));
  };
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" aria-label={`Models for ${providerName(choice.provider)}`}>
      <legend className="mb-1.5 text-sm font-medium">Models</legend>
      <div className="flex flex-wrap gap-1.5">
        {choice.allModels.map((model) => {
          const on = kept.has(model.id);
          return (
            <button
              key={model.id}
              type="button"
              role="checkbox"
              aria-checked={on}
              disabled={on && kept.size === 1}
              title={on && kept.size === 1 ? "The pickers need at least one model" : undefined}
              onClick={() => toggle(model.id)}
              className={cn(
                "rounded-lg px-2.5 py-1 text-xs transition-colors",
                on ? "bg-teal-600/10 text-teal-900 ring-1 ring-teal-600/50 dark:text-teal-200 dark:ring-teal-300/50" : "text-muted-foreground ring-1 ring-foreground/10 hover:bg-foreground/5",
              )}
            >
              {model.name}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Spec 63: one reasoning level per provider, for the main agent and every worker on it. */
function PickerReasoning({ choice, onSave }: { choice: MainAgentChoice; onSave(key: string, value: string): void }) {
  if (choice.thoughtLevels.length === 0) return null;
  const fallback = choice.thoughtLevels.find((level) => level.id === choice.defaultThoughtLevel)?.name ?? choice.defaultThoughtLevel;
  // Some agents offer a level called Default themselves; then that one stands for no choice.
  const own = choice.thoughtLevels.find((level) => level.id.toLowerCase() === "default" || level.name.toLowerCase() === "default");
  const options = own ? choice.thoughtLevels : [{ id: "", name: fallback ? `Default (${fallback})` : "Default" }, ...choice.thoughtLevels];
  const current = choice.reasoning ?? (own ? own.id : "");
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-sm font-medium" id={`reasoning-${choice.provider}`}>
        Reasoning
      </span>
      <div role="radiogroup" aria-labelledby={`reasoning-${choice.provider}`} className="flex w-fit max-w-full flex-wrap gap-0.5 rounded-lg bg-foreground/5 p-0.5">
        {options.map((level) => (
          <button
            key={level.id}
            type="button"
            role="radio"
            aria-checked={current === level.id}
            onClick={() => onSave(`pickers.${choice.provider}.reasoning`, level.id === "" || level === own ? "null" : JSON.stringify(level.id))}
            className="rounded-md px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-sm dark:aria-checked:bg-white/10"
          >
            {level.name}
          </button>
        ))}
      </div>
    </div>
  );
}

const PROVIDER_CLASS: Record<ProviderStatus, string> = {
  ready: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  notInstalled: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  notSignedIn: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  error: "bg-destructive/10 text-destructive",
};

/** Spec 65: what went wrong, and nothing else. Checks a provider does not offer are not problems. */
function Problems({ report }: { report: ProviderReport }) {
  const problems = report.checks.filter((check) => check.status === "fail" || check.status === "error");
  if (problems.length === 0 && report.status === "ready") {
    return null;
  }
  return (
    <ul className="flex flex-col gap-2 border-l-2 border-amber-500/60 pl-3" aria-label={`Problems for ${providerName(report.provider)}`}>
      {report.status !== "ready" && report.statusDetail && (problems.length === 0 || report.status === "notSignedIn") && (
        <li className="text-sm">
          <span className="font-medium text-amber-950 dark:text-amber-200">{PROVIDER_LABEL[report.status]}</span>
          <span className="block font-mono text-xs text-muted-foreground">{report.statusDetail}</span>
        </li>
      )}
      {problems.map((check) => (
        <li key={check.id} className="text-sm">
          <span className="font-medium text-amber-950 dark:text-amber-200">{check.title}</span>
          <span className="block font-mono text-xs whitespace-pre-wrap text-muted-foreground">{check.detail}</span>
        </li>
      ))}
    </ul>
  );
}

function AllChecks({ report }: { report: ProviderReport }) {
  return (
    <details className="group">
      <summary className="cursor-pointer text-xs text-muted-foreground select-none hover:text-foreground">All checks ({report.checks.length})</summary>
      <Table aria-label={`Checks for ${providerName(report.provider)}`} className="mt-2">
        <TableHeader>
          <TableRow>
            <TableHead>Check</TableHead>
            <TableHead>Result</TableHead>
            <TableHead>Detail</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {report.checks.map((check) => (
            <TableRow key={check.id}>
              <TableCell className="whitespace-normal">{check.title}</TableCell>
              <TableCell>
                <Status status={check.status} />
              </TableCell>
              <TableCell className="text-xs whitespace-normal text-muted-foreground">{check.detail}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </details>
  );
}

/** Spec 65: everything about one provider in one group, with its own probe. */
function Provider({ report, choice, probe, onProbe, onSave, onGeminiAccount }: { onGeminiAccount?: GeminiLogin; report: ProviderReport; choice: MainAgentChoice | undefined; probe: ProbeRun; onProbe(): void; onSave(key: string, value: string): void }) {
  const limited = report.status === "ready" && (!report.gateMode || choice?.available === false ||
    report.checks.some((check) => check.status === "fail" || check.status === "error"));
  const mine = probe.running && (probe.provider === report.provider || probe.provider === null);
  return (
    <section aria-label={providerName(report.provider)}>
      <Panel className="@container gap-3">
        <header className="flex flex-wrap items-center gap-2.5">
          <h3 className="font-heading text-base font-semibold">{providerName(report.provider)}</h3>
          <Badge className={limited ? PROVIDER_CLASS.error : PROVIDER_CLASS[report.status]}>
            {limited ? "Limited" : PROVIDER_LABEL[report.status]}
          </Badge>
          <Button variant="outline" size="sm" className="ml-auto" disabled={probe.running} onClick={onProbe} aria-label={`Probe ${providerName(report.provider)}`}>
            <IconPlayerPlay data-icon="inline-start" />
            {mine ? "Probing…" : "Probe"}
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
        {/* Lucas: the models show whenever the probe saw some, even if the provider cannot lead a thread. */}
        {choice && (choice.allModels.length > 0 || choice.thoughtLevels.length > 0) && (
          <div className="grid gap-3 border-t border-black/[0.06] pt-2.5 @min-[38rem]:grid-cols-2 dark:border-white/[0.06]">
            <PickerModels choice={choice} onSave={onSave} />
            <PickerReasoning choice={choice} onSave={onSave} />
          </div>
        )}
        {report.checks.length > 0 && <AllChecks report={report} />}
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

const VERSION_LABEL = {
  current: "Up to date", pending: "Awaiting check", verified: "Ready to switch", failed: "Check failed",
};

function AdapterVersions({ versions, busy, onChange }: {
  versions: ProviderVersion[];
  busy: boolean;
  onChange(provider: string | null, action: VersionAction): void;
}) {
  if (!versions.length) return null;
  return (
    <Panel className="gap-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-heading font-semibold">Adapter versions</h3>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => onChange(null, "sync")}>Sync all</Button>
      </header>
      <p className="text-sm text-muted-foreground">Sync checks the version configured by Harness or providers.json. Switching affects new sessions. Pinned adapters skip sync.</p>
      {versions.map((v) => (
        <div key={v.provider} className="flex flex-wrap items-center gap-2 border-t pt-3 text-sm">
          <div className="mr-auto flex flex-col gap-1">
            <strong>{providerName(v.provider)}</strong>
            <div className="flex flex-wrap gap-x-3 text-muted-foreground">
              <span>{v.active ? `Active ${v.active}` : "No verified version"}</span>
              <span>{v.target === "Installed" ? "Managed externally" : `Target ${v.target}`}</span>
              <span>{v.pinned ? "Pinned" : VERSION_LABEL[v.state]}</span>
            </div>
            {v.problem && <ErrorText>{v.problem}</ErrorText>}
          </div>
          {(v.canPin || v.pinned) && <Button size="sm" variant="outline" disabled={busy} onClick={() => onChange(v.provider, v.pinned ? "unpin" : "pin")}>{v.pinned ? "Unpin" : "Pin"}</Button>}
          {v.previous && <Button size="sm" variant="outline" disabled={busy} onClick={() => onChange(v.provider, "rollback")}>Roll back to {v.previous}</Button>}
          {v.state === "verified" && !v.pinned && <Button size="sm" disabled={busy} onClick={() => onChange(v.provider, "activate")}>Use {v.target}</Button>}
          <Button size="sm" variant="outline" disabled={busy || v.pinned} aria-label={`Sync ${providerName(v.provider)}`} onClick={() => onChange(v.provider, "sync")}>Sync</Button>
        </div>
      ))}
    </Panel>
  );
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
}

function ProbeAll({ probe, onRunProbe }: { probe: ProbeRun; onRunProbe(provider: string | null): void }) {
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button variant="outline" disabled={probe.running} onClick={() => onRunProbe(null)}>
          <IconPlayerPlay data-icon="inline-start" />
          {probe.running && probe.provider === null ? "Probing…" : "Probe all"}
        </Button>
      </div>
      {probe.running && probe.provider === null && (
        <p className="font-mono text-xs text-muted-foreground" aria-live="polite">
          {probe.lines.at(-1) ?? "Starting…"}
        </p>
      )}
      {probe.error && probe.provider === null && <ErrorText>{probe.error}</ErrorText>}
    </div>
  );
}

export function MatrixPage({ loaded, probe, onRunProbe, choices = [], onPicker = () => undefined, versions = [], onVersion, onGeminiAccount }: Props) {
  const adapters = onVersion && <AdapterVersions versions={versions} busy={probe.running} onChange={onVersion} />;
  if (loaded.state === "loading") return null;
  if (loaded.state === "error") {
    return (
      <Page title="Providers">
        {adapters}
        <p className="text-sm text-muted-foreground">Could not read the last probe: {loaded.message}</p>
        <ProbeAll probe={probe} onRunProbe={onRunProbe} />
      </Page>
    );
  }
  const { matrix } = loaded;
  const setup = onGeminiAccount && !matrix?.providers.some((p) => p.provider === "gemini") && (
    <Panel className="gap-3">
      <header className="flex items-center justify-between">
        <h3 className="font-heading font-semibold">Gemini</h3>
        <Button size="sm" variant="outline" disabled={probe.running} onClick={() => onRunProbe("gemini")}>Probe Gemini</Button>
      </header>
      <GeminiAccount run={onGeminiAccount} disabled={probe.running} />
    </Panel>
  );
  if (!matrix || matrix.providers.length === 0) {
    return (
      <Page title="Providers">
        {adapters}
        {setup}
        <Panel>
          <p className="text-sm text-muted-foreground">No probe yet.</p>
        </Panel>
        <ProbeAll probe={probe} onRunProbe={onRunProbe} />
      </Page>
    );
  }
  return (
    <Page title="Providers" description={`Last probe ${matrix.date}`}>
      {setup}
      {matrix.providers.map((report) => (
        <Provider
          key={report.provider}
          onGeminiAccount={onGeminiAccount}
          report={report}
          choice={choices.find((choice) => choice.provider === report.provider)}
          probe={probe}
          onProbe={() => onRunProbe(report.provider)}
          onSave={onPicker}
        />
      ))}
      <ProbeAll probe={probe} onRunProbe={onRunProbe} />
      {adapters}
    </Page>
  );
}
