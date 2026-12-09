import type { CapabilityMatrix } from "../contracts/CapabilityMatrix";
import type { CheckStatus } from "../contracts/CheckStatus";
import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { ProviderReport } from "../contracts/ProviderReport";
import type { ProviderStatus } from "../contracts/ProviderStatus";
import { IconPlayerPlay } from "@tabler/icons-react";

import { ErrorText, Page, Panel } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type Loaded =
  | { state: "loading" }
  | { state: "ready"; matrix: CapabilityMatrix | null }
  | { state: "error"; message: string };

const STATUS_LABEL: Record<CheckStatus, string> = {
  pass: "works",
  fail: "broken",
  unsupported: "not offered",
  error: "error",
  notReached: "not reached",
};

const PROVIDER_LABEL: Record<ProviderStatus, string> = {
  ready: "ready",
  notInstalled: "not installed",
  notSignedIn: "not signed in",
  error: "error",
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
    <fieldset className="flex flex-col gap-2" aria-label={`Models in the pickers for ${choice.provider}`}>
      <legend className="mb-1 text-sm font-medium">In the pickers</legend>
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
                "rounded-full px-3 py-1 text-xs transition-colors",
                on ? "bg-primary/15 text-foreground ring-1 ring-primary/40" : "text-muted-foreground ring-1 ring-foreground/10 hover:bg-foreground/5",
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
  const options = [{ id: "", name: fallback ? `Default (${fallback})` : "Default" }, ...choice.thoughtLevels];
  const current = choice.reasoning ?? "";
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium" id={`reasoning-${choice.provider}`}>
        Reasoning
      </span>
      <div role="radiogroup" aria-labelledby={`reasoning-${choice.provider}`} className="flex w-fit rounded-full bg-foreground/5 p-0.5">
        {options.map((level) => (
          <button
            key={level.id}
            type="button"
            role="radio"
            aria-checked={current === level.id}
            onClick={() => onSave(`pickers.${choice.provider}.reasoning`, level.id === "" ? "null" : JSON.stringify(level.id))}
            className="rounded-full px-3 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-sm dark:aria-checked:bg-white/10"
          >
            {level.name}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">The main agent and every worker on {choice.provider} think at this level.</p>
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
  const skipped = report.checks.filter((check) => check.status === "notReached").length;
  if (problems.length === 0 && report.status === "ready") {
    return <p className="text-sm text-emerald-700 dark:text-emerald-300">Every check works.</p>;
  }
  return (
    <ul className="flex flex-col gap-2" aria-label={`Problems for ${report.provider}`}>
      {report.status !== "ready" && report.statusDetail && problems.length === 0 && (
        <li className="text-sm">
          <span className="text-destructive">{PROVIDER_LABEL[report.status]}</span>
          <span className="block font-mono text-xs text-muted-foreground">{report.statusDetail}</span>
        </li>
      )}
      {problems.map((check) => (
        <li key={check.id} className="text-sm">
          <span className="text-destructive">{check.title}</span>
          <span className="block font-mono text-xs whitespace-pre-wrap text-muted-foreground">{check.detail}</span>
        </li>
      ))}
      {skipped > 0 && <li className="text-xs text-muted-foreground">{skipped === 1 ? "1 check was" : `${skipped} checks were`} not reached after that.</li>}
    </ul>
  );
}

function AllChecks({ report }: { report: ProviderReport }) {
  return (
    <details className="group">
      <summary className="cursor-pointer text-xs text-muted-foreground select-none hover:text-foreground">All checks ({report.checks.length})</summary>
      <Table aria-label={`Checks for ${report.provider}`} className="mt-2">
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
              <TableCell>{check.title}</TableCell>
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
function Provider({ report, choice, probe, onProbe, onSave }: { report: ProviderReport; choice: MainAgentChoice | undefined; probe: ProbeRun; onProbe(): void; onSave(key: string, value: string): void }) {
  const working = report.checks.filter((check) => check.status === "pass").length;
  const mine = probe.running && (probe.provider === report.provider || probe.provider === null);
  const facts = [
    report.agent,
    report.gateMode ? `write turns in ${report.gateMode}` : null,
    report.peakMemoryBytes !== null ? `peak ${Math.round(report.peakMemoryBytes / 1_048_576)} MB` : null,
  ].filter((fact): fact is string => fact !== null);
  return (
    <section aria-label={report.provider}>
      <Panel className="gap-5 px-5">
        <header className="flex items-center gap-3">
          <h3 className="font-heading text-base font-semibold">{report.provider}</h3>
          <Badge className={PROVIDER_CLASS[report.status]}>{PROVIDER_LABEL[report.status]}</Badge>
          {report.checks.length > 0 && (
            <span className="text-xs text-muted-foreground">
              {working} of {report.checks.length} checks work
            </span>
          )}
          <Button variant="outline" size="sm" className="ml-auto" disabled={probe.running} onClick={onProbe} aria-label={`Probe ${report.provider}`}>
            <IconPlayerPlay data-icon="inline-start" />
            {mine ? "Probing…" : "Probe"}
          </Button>
        </header>
        {facts.length > 0 && <p className="-mt-3 text-xs text-muted-foreground">{facts.join(" · ")}</p>}
        {mine ? (
          <p className="font-mono text-xs text-muted-foreground" aria-live="polite">
            {probe.lines.at(-1) ?? "Starting the agent; this can take a minute."}
          </p>
        ) : (
          <Problems report={report} />
        )}
        {!mine && probe.error && probe.provider === report.provider && <ErrorText>{probe.error}</ErrorText>}
        {choice?.available && (
          <div className="flex flex-col gap-5 border-t border-black/[0.06] pt-5 dark:border-white/[0.06]">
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

interface Props {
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
          {probe.lines.at(-1) ?? "Starting each provider's agent; this can take a few minutes."}
        </p>
      )}
      {probe.error && probe.provider === null && <ErrorText>{probe.error}</ErrorText>}
    </div>
  );
}

export function MatrixPage({ loaded, probe, onRunProbe, choices = [], onPicker = () => undefined }: Props) {
  if (loaded.state === "loading") return null;
  if (loaded.state === "error") {
    return (
      <Page title="Providers">
        <p className="text-sm text-muted-foreground">Could not read the last probe: {loaded.message}</p>
        <ProbeAll probe={probe} onRunProbe={onRunProbe} />
      </Page>
    );
  }
  const { matrix } = loaded;
  if (!matrix || matrix.providers.length === 0) {
    return (
      <Page title="Providers">
        <Panel className="px-5">
          <p className="text-sm text-muted-foreground">No probe yet. Run the probe to check Claude Code, Codex and Gemini on this computer.</p>
        </Panel>
        <ProbeAll probe={probe} onRunProbe={onRunProbe} />
      </Page>
    );
  }
  return (
    <Page title="Providers" description={`Last probe ${matrix.date} on ${matrix.os}, Harness ${matrix.harnessVersion}`}>
      {matrix.providers.map((report) => (
        <Provider
          key={report.provider}
          report={report}
          choice={choices.find((choice) => choice.provider === report.provider)}
          probe={probe}
          onProbe={() => onRunProbe(report.provider)}
          onSave={onPicker}
        />
      ))}
      <ProbeAll probe={probe} onRunProbe={onRunProbe} />
    </Page>
  );
}
