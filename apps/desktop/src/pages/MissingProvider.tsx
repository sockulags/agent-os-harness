import { useState } from "react";

import type { ProbeRun } from "./MatrixPage";
import { installHelp } from "./checkWords";
import { TechnicalDetail, versionNeedsUser } from "./ProviderHealth";
import type { ProviderReport } from "../contracts/ProviderReport";
import type { ProviderVersion } from "../contracts/ProviderVersion";
import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import { providerName } from "@/lib/utils";

/** Whether the user simply does not have the provider. An adapter Harness manages and could not fetch is a problem to show in full. */
export function isMissing(report: ProviderReport, version: ProviderVersion | undefined): boolean {
  const managed = !!version && version.target !== "Installed";
  return report.status === "notInstalled" && !(managed && versionNeedsUser(version));
}

/** Spec 65: a provider that is not installed is one quiet line. How to install it is one click away. */
export function MissingProvider({ report, probe, onProbe }: { report: ProviderReport; probe: ProbeRun; onProbe(): void }) {
  const [open, setOpen] = useState(false);
  const name = providerName(report.provider);
  const { help, detail } = installHelp(report);
  const mine = probe.running && (probe.provider === report.provider || probe.provider === null);
  return (
    <section aria-label={name} className="flex flex-col gap-1.5 px-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-sm font-medium text-muted-foreground">{name}</h3>
        <span className="mr-auto text-xs text-muted-foreground">Not installed</span>
        {report.statusDetail && (
          <Button variant="ghost" size="xs" aria-expanded={open} onClick={() => setOpen(!open)}>How to install</Button>
        )}
        <Button variant="ghost" size="xs" disabled={probe.running} onClick={onProbe} aria-label={`Check again for ${name}`}
          title="If it is installed now, this sends a short prompt and uses a little of your usage">
          {mine ? "Checking…" : "Check again"}
        </Button>
      </div>
      {open && (
        <div className="text-xs text-muted-foreground">
          <p className="whitespace-pre-wrap">{help}</p>
          {detail && <TechnicalDetail>{detail}</TechnicalDetail>}
        </div>
      )}
      {!mine && probe.error && probe.provider === report.provider && <ErrorText>{probe.error}</ErrorText>}
    </section>
  );
}
