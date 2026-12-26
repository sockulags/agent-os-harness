import { plain } from "@/lib/plain";
import { useCallback, useEffect, useState } from "react";

import type { Api } from "@/api";
import { Button } from "@/components/ui/button";
import type { PullWatch } from "@/contracts/PullWatch";
import { message } from "@/lib/utils";

export type WatchApi = Pick<Api, "automations" | "watchPull" | "unwatchPull" | "onAutomationsChanged">;

/** Lets failed checks and new comments on one pull request wake this thread. */
export function WatchPull({ api, thread, repository, number }: { api: WatchApi; thread: string; repository: string; number: number }) {
  const { automations } = api;
  const [watch, setWatch] = useState<PullWatch | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(() => automations?.().then(
    ({ watches }) => setWatch(watches.find((row) => row.repository === repository && row.number === number) ?? null),
    (failure: unknown) => setError(message(failure)),
  ), [automations, repository, number]);
  useEffect(() => void refresh(), [refresh]);
  useEffect(() => api.onAutomationsChanged?.(() => void refresh()), [api, refresh]);
  if (!automations || !api.watchPull || !api.unwatchPull) return null;

  const here = watch?.thread === thread;
  const change = async (work: Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work;
      await refresh();
    } catch (failure) {
      setError(message(failure));
    }
    setBusy(false);
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <Button size="sm" variant="outline" aria-pressed={here} disabled={busy || watch === undefined}
        onClick={() => void change(here ? api.unwatchPull!(repository, number) : api.watchPull!(thread, number))}>
        {here ? "Stop telling the agent" : "Tell the agent"}
      </Button>
      <span className="min-w-0 flex-1 basis-56">
        {here ? "The agent hears of failed checks and new comments, and goes on."
          : watch ? "Another thread watches this pull request. Watching here moves it."
          : "When checks fail or someone comments, the agent hears of it and goes on."}
      </span>
      {here && watch.whenChecksPass && <p className="basis-full wrap-anywhere">When all checks pass, the thread is told to: {watch.whenChecksPass}</p>}
      {here && watch.problem && <p className="basis-full text-foreground">{plain(watch.problem)}</p>}
      {error && <p role="alert" className="basis-full text-destructive">{error}</p>}
    </div>
  );
}
