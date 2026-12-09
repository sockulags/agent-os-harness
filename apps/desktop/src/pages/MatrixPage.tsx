import type { CapabilityMatrix } from "../contracts/CapabilityMatrix";
import type { CheckStatus } from "../contracts/CheckStatus";
import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { ProviderReport } from "../contracts/ProviderReport";
import type { ProviderStatus } from "../contracts/ProviderStatus";
import { IconPlayerPlay } from "@tabler/icons-react";

import { ErrorText, Page, Panel, SectionTitle } from "@/components/page";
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

function Provider({ report, choice, onSave }: { report: ProviderReport; choice: MainAgentChoice | undefined; onSave(key: string, value: string): void }) {
  const status = report.statusDetail
    ? `${PROVIDER_LABEL[report.status]}: ${report.statusDetail}`
    : PROVIDER_LABEL[report.status];
  return (
    <section className="flex flex-col gap-3" aria-label={report.provider}>
      <SectionTitle>{report.provider}</SectionTitle>
      <ul className="flex flex-col gap-0.5 text-sm text-muted-foreground">
        <li>Status: {status}</li>
        {report.agent && <li>Adapter: {report.agent}</li>}
        {report.gateMode && (
          <li>
            Mode for write turns: <code>{report.gateMode}</code>
          </li>
        )}
        {report.peakMemoryBytes !== null && (
          <li>Peak memory: {Math.round(report.peakMemoryBytes / 1_048_576)} MB</li>
        )}
      </ul>
      {choice?.available && (
        <Panel className="px-5">
          <PickerModels choice={choice} onSave={onSave} />
          <PickerReasoning choice={choice} onSave={onSave} />
        </Panel>
      )}
      <Panel className="py-1">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Check</TableHead>
              <TableHead>Result</TableHead>
              <TableHead>Detail</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.checks.map((check) => (
              <TableRow key={check.id}>
                <TableCell className="pl-5">{check.title}</TableCell>
                <TableCell>
                  <Status status={check.status} />
                </TableCell>
                <TableCell className="text-xs whitespace-normal text-muted-foreground">{check.detail}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Panel>
    </section>
  );
}

interface ProbeRun {
  running: boolean;
  lines: string[];
  error: string | null;
}

function ProbeControls({ probe, onRunProbe }: { probe: ProbeRun; onRunProbe(): void }) {
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button variant="outline" disabled={probe.running} onClick={onRunProbe}>
          <IconPlayerPlay data-icon="inline-start" />
          {probe.running ? "Probing…" : "Run probe"}
        </Button>
      </div>
      {probe.running && (
        <p className="font-mono text-xs text-muted-foreground" aria-live="polite">
          {probe.lines.at(-1) ?? "Starting each provider's agent; this can take a few minutes."}
        </p>
      )}
      {probe.error && <ErrorText>{probe.error}</ErrorText>}
    </div>
  );
}

interface Props {
  loaded: Loaded;
  probe: ProbeRun;
  onRunProbe(): void;
  /** What the pickers offer per provider (spec 63). */
  choices?: MainAgentChoice[];
  /** Saves a picker setting; `value` is JSON. */
  onPicker?(key: string, value: string): void;
}

export function MatrixPage({ loaded, probe, onRunProbe, choices = [], onPicker = () => undefined }: Props) {
  if (loaded.state === "loading") return null;
  const controls = <ProbeControls probe={probe} onRunProbe={onRunProbe} />;
  if (loaded.state === "error") {
    return (
      <Page title="Providers">
        <p className="text-sm text-muted-foreground">Could not read the probe matrix: {loaded.message}</p>
        {controls}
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
        {controls}
      </Page>
    );
  }
  const titles = matrix.providers[0]?.checks.map((check) => ({ id: check.id, title: check.title })) ?? [];
  return (
    <Page title="Providers" description={`Probe from ${matrix.date} on ${matrix.os}, Harness ${matrix.harnessVersion}`}>
      {controls}
      <Panel className="py-1">
        <Table aria-label="Capability matrix">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Check</TableHead>
              {matrix.providers.map((report) => (
                <TableHead key={report.provider} className="text-center">
                  {report.provider}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {titles.map(({ id, title }) => (
              <TableRow key={id}>
                <TableCell className="pl-5">{title}</TableCell>
                {matrix.providers.map((report) => {
                  const check = report.checks.find((candidate) => candidate.id === id);
                  return (
                    <TableCell key={report.provider} className="text-center">
                      <Status status={check?.status ?? "notReached"} />
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Panel>
      {matrix.providers.map((report) => (
        <Provider key={report.provider} report={report} choice={choices.find((choice) => choice.provider === report.provider)} onSave={onPicker} />
      ))}
    </Page>
  );
}
