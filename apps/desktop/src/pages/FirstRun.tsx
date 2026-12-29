import { useState } from "react";
import { AddonList } from "@/addons/AddonsPage";
import type { MainAgentChoice } from "@/contracts/MainAgentChoice";
import type { Trust } from "@/contracts/Trust";
import type { useProviders } from "@/useProviders";
import { providerName } from "@/lib/utils";
import { TRUST, TRUST_LABEL } from "./trust";
import { problemsIn } from "./checkWords";
import { Button } from "@/components/ui/button";

const EXAMPLES = [
  "Explain how this code is built and where to start reading",
  "Find a bug that users would notice, and fix it",
  "Add tests where they are missing most",
];

export type Connection = Pick<ReturnType<typeof useProviders>, "probe" | "runProbe">;

interface Props {
  connection: Connection;
  choice: MainAgentChoice | null;
  trust: Trust;
  folder?: string;
  drafting: boolean;
  onOpenProviders(): void;
  onExample(text: string): void;
}

/** The guide never sends a test or a first message on its own. */
export function FirstRun({ connection, choice, trust, folder, drafting, onOpenProviders, onExample }: Props) {
  const { probe, runProbe } = connection;
  const [result, setResult] = useState<{ provider: string; passed: boolean }>();
  const provider = choice?.provider;
  const name = provider && providerName(provider);
  const testing = probe.running && probe.provider === provider;
  const error = probe.provider === provider && probe.error;
  const tested = result && result.provider === provider;
  const passed = tested && result.passed && choice?.available;
  const test = async () => {
    if (!provider || probe.running) return;
    setResult(undefined);
    const report = await runProbe(provider);
    setResult({ provider, passed: Boolean(report?.status === "ready" && report.gateMode && !problemsIn(report).length) });
  };
  return (
    <section aria-label="Getting started" className="flex flex-col gap-3 text-sm">
      <div className="flex flex-col gap-3 rounded-2xl border bg-background/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">1. {name ? `Connect to ${name}` : "Connect a provider"}</h2>
          {provider && <Button variant="outline" size="sm" disabled={probe.running} onClick={test}>
            {testing ? "Testing…" : tested ? "Test again" : "Test connection"}
          </Button>}
        </div>
        <div className="text-muted-foreground" role="status">
          {testing ? `Checking ${name}…` : error || (tested
            ? passed ? `${name} passed the connection checks.` : "Some checks did not pass. Review the provider settings."
            : name ? "The test sends a short prompt and counts toward your usage limit." : "Install a provider and sign in to get started.")}
          {!passed && !testing && <Button variant="link" className="ml-1 h-auto px-1" onClick={onOpenProviders}>Open providers</Button>}
        </div>
        <div className="border-t pt-3">
          <h2 className="font-semibold">2. Choose what the agent can access</h2>
          <p className="mt-1 text-muted-foreground wrap-anywhere">
            {folder ? `Working in ${folder}.` : "Choose a folder above for code tasks, or leave it empty for a general question."}
            {" "}Select the shield to change permissions. {TRUST_LABEL[trust]} · {TRUST[trust]}
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-3 rounded-2xl border bg-background/60 p-4">
        <div>
          <h2 className="font-semibold">3. Choose what you use Squad for</h2>
          <p className="mt-1 text-muted-foreground">Work with code is always there. You can change this later under Settings → Add-ons.</p>
        </div>
        <AddonList />
      </div>
      <h2 className="font-semibold">4. {drafting ? "Review your message and select the send button" : "Write your first task or start from an idea"}</h2>
      {!drafting && <ul className="flex flex-col gap-2">
        {EXAMPLES.map((text) => (
          <li key={text}>
            <Button variant="outline" className="h-auto min-h-10 w-full justify-start py-2 text-left font-normal whitespace-normal" onClick={() => onExample(text)}>{text}</Button>
          </li>
        ))}
      </ul>}
    </section>
  );
}
