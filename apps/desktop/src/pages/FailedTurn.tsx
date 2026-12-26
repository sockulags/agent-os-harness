import { IconAlertCircle } from "@tabler/icons-react";

import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { plain } from "@/lib/plain";
import { providerName } from "@/lib/utils";

interface Props {
  why: string;
  /** The one that has the thread now. */
  provider: string;
  /** Something was done before it stopped, so it goes on instead of starting over. */
  begun: boolean;
  /** The files the thread has changed so far. */
  files: number;
  onFiles(): void;
  onRetry(): void;
  /** Another provider that can take over, and how. */
  other?: { provider: string; take(): void };
}

const TAKES = 20_000;

/** A turn that failed: why, what is left of it, and the ways on. */
export function FailedTurn({ why, provider, begun, files, onFiles, onRetry, other }: Props) {
  // The other one tries as soon as it has the thread. A change that did not come through is not picked up later.
  const taking = useRef<{ provider: string; at: number } | null>(null);
  useEffect(() => {
    if (taking.current?.provider !== provider) return;
    const soon = performance.now() - taking.current.at < TAKES;
    taking.current = null;
    if (soon) onRetry();
  });
  return (
    <section aria-label="Why it stopped" className="flex gap-2.5 rounded-xl border border-red-500/40 bg-red-500/5 px-4 py-3 text-sm">
      <IconAlertCircle className="mt-px size-4.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden />
      <div className="min-w-0 flex-1">
        <p role="alert" className="font-medium whitespace-pre-wrap wrap-anywhere">{plain(why)}</p>
        <p className="mt-0.5 text-muted-foreground">
          {files > 0 && <><button type="button" className="tap text-foreground underline underline-offset-2" onClick={onFiles}>{files} changed {files === 1 ? "file" : "files"}</button> {files === 1 ? "is" : "are"} kept. </>}
          {begun ? "A new try goes on from where it stopped." : "A new try sends your message once more."}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" onClick={onRetry}>Try again</Button>
          {other && <Button size="sm" variant="outline"  onClick={() => { taking.current = { provider: other.provider, at: performance.now() }; other.take(); }}>Try again with {providerName(other.provider)}</Button>}
        </div>
      </div>
    </section>
  );
}
