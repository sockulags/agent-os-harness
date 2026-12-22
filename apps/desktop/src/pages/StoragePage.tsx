import { useCallback, useEffect, useState } from "react";

import type { Api } from "@/api";
import { ErrorText, Page, Panel } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { StorageUse } from "@/contracts/StorageUse";
import { message } from "@/lib/utils";

const AREAS: Record<string, string> = {
  threads: "Conversations",
  media: "Attachments and rendered results",
  "thread-worktrees": "Working copies for parallel threads",
  worktrees: "Working copies for workers",
  adapters: "Provider adapters",
  scratch: "Threads without a project",
  checks: "Check output",
  logs: "Logs",
};

function size(bytes: number): string {
  const units = ["B", "kB", "MB", "GB", "TB"];
  let unit = 0;
  while (bytes >= 1000 && unit < units.length - 1) {
    bytes /= 1000;
    unit++;
  }
  return `${bytes < 10 && unit > 0 ? bytes.toFixed(1) : Math.round(bytes)} ${units[unit]}`;
}

interface Props {
  api: Pick<Api, "restoreThread" | "deleteThread" | "removeUnusedAdapters">;
  load: NonNullable<Api["storage"]>;
  onThreads(): void;
}

/** Disk use, and the archived threads with a way back or out. */
export function StoragePage({ api, load, onThreads }: Props) {
  const [use, setUse] = useState<StorageUse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const refresh = useCallback(() => load().then(setUse, (failure: unknown) => setError(message(failure))), [load]);
  useEffect(() => void refresh(), [refresh]);

  const run = async (work: Promise<void> | undefined) => {
    setBusy(true);
    setError(null);
    try {
      await work;
      onThreads();
    } catch (failure) {
      setError(message(failure));
    }
    setConfirming(null);
    await refresh();
    setBusy(false);
  };

  return (
    <Page title="Storage" description={use ? use.folder : undefined}>
      {error && <ErrorText>{error}</ErrorText>}
      {!use && !error && <p role="status" className="text-sm text-muted-foreground">Measuring…</p>}
      {use && (
        <>
          <Panel className="gap-2">
            <h3 className="font-heading text-base font-semibold">Disk use</h3>
            <ul className="flex flex-col gap-1 text-sm" aria-label="Disk use">
              {use.areas.map((area) => (
                <li key={area.name} className="flex justify-between gap-3">
                  <span title={area.name}>{AREAS[area.name] ?? area.name}</span>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">{size(area.bytes)}</span>
                </li>
              ))}
            </ul>
            {use.unusedAdapters > 0 && (
              <Button className="self-start" variant="outline" size="sm" disabled={busy} onClick={() => void run(api.removeUnusedAdapters?.())}>
                Remove unused adapters ({size(use.unusedAdapters)})
              </Button>
            )}
          </Panel>
          <Panel className="@container gap-2">
            <h3 className="font-heading text-base font-semibold">Archived threads</h3>
            <p className="text-xs text-muted-foreground">Deleting removes the conversation, its results and its workers’ copies, and the files of a thread without a project. Project files, attachments and parallel copies with changes stay.</p>
            {use.archived.length === 0 && <p className="text-sm text-muted-foreground">No archived threads.</p>}
            <ul className="flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.05]" aria-label="Archived threads">
              {use.archived.map((thread) => (
                <li key={thread.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="truncate font-medium" title={thread.title}>{thread.title}</p>
                    <p className="text-xs text-muted-foreground wrap-anywhere">
                      {[thread.createdAt.slice(0, 10), thread.project, size(thread.bytes)].filter(Boolean).join(" · ")}
                    </p>
                    {thread.folderMissing && <p className="text-xs text-amber-800 dark:text-amber-300">Its folder is gone. You can still read it.</p>}
                  </div>
                  {confirming === thread.id ? (
                    <>
                      <Button variant="destructive" size="xs" disabled={busy} aria-label={`Delete ${thread.title} permanently`} onClick={() => void run(api.deleteThread?.(thread.id))}>Delete permanently</Button>
                      <Button variant="ghost" size="xs" disabled={busy} onClick={() => setConfirming(null)}>Cancel</Button>
                    </>
                  ) : (
                    <>
                      <Button variant="outline" size="xs" disabled={busy} aria-label={`Restore ${thread.title}`} onClick={() => void run(api.restoreThread?.(thread.id))}>Restore</Button>
                      <Button variant="ghost" size="xs" disabled={busy} aria-label={`Delete ${thread.title}`} onClick={() => setConfirming(thread.id)}>Delete</Button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </Panel>
        </>
      )}
    </Page>
  );
}
