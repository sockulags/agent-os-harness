import { useEffect, useSyncExternalStore } from "react";
import { IconCheck, IconDownload } from "@tabler/icons-react";

import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { LargeSpeechStep } from "@/contracts/LargeSpeechStep";
import type { LargeSpeechApi } from "./large";

const doing = (step: LargeSpeechStep) => {
  switch (step.kind) {
    case "engine": return `Downloading the engine, ${step.percent}% of 655 MB`;
    case "unpacking": return "Installing the engine…";
    case "model": return `Downloading the model, ${step.percent}% of 3.1 GB`;
  }
};

/** Under the engine setting, while KB-Whisper large is chosen. */
export function LargeSpeechInstall({ large }: { large: LargeSpeechApi }) {
  const { state, step, error } = useSyncExternalStore(large.subscribe, large.snapshot);
  useEffect(() => { void large.check().catch(() => undefined); }, [large]);
  if (!state) return null;
  return <div className="flex flex-col gap-2 border-t border-black/[0.05] pt-2.5 text-xs text-muted-foreground dark:border-white/[0.05]">
    {step ? <>
      <p role="status">{doing(step)}</p>
      <div role="progressbar" aria-label="KB-Whisper large" aria-valuemin={0} aria-valuemax={100} aria-valuenow={step.kind === "unpacking" ? undefined : step.percent}
        className="h-1.5 overflow-hidden rounded-full bg-foreground/10">
        <div className="h-full rounded-full bg-primary" style={{ width: step.kind === "unpacking" ? "100%" : `${step.percent}%` }} />
      </div>
      <p>You can close the settings. TinyASR writes Swedish until this is done.</p>
    </> : state === "installed" ? <p className="flex items-center gap-1.5"><IconCheck className="size-4 text-primary" />KB-Whisper large is installed. Squad and Referat share it.</p>
      : state === "unsupported" ? <p>This computer has no Nvidia graphics card with a driver installed. Choose KB-Whisper small instead.</p>
      : <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-prose flex-1">Downloads 3.7 GB and shares it with Referat. TinyASR writes Swedish until it is installed.</p>
        <Button size="sm" onClick={() => void large.install()}><IconDownload />{error ? "Try again" : "Install"}</Button>
      </div>}
    {error && !step && <ErrorText className="text-xs">{error}</ErrorText>}
  </div>;
}
