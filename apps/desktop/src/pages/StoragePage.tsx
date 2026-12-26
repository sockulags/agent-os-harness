import { type ReactNode, useCallback, useEffect, useState } from "react";

import type { Api } from "@/api";
import { ErrorText, Page, Panel } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { StorageUse } from "@/contracts/StorageUse";
import { size } from "@/lib/bytes";
import { day } from "@/lib/day";
import { message } from "@/lib/utils";
import { StorageCopies } from "./StorageCopies";

const AREAS: Record<string, string> = {
  threads: "Conversations",
  media: "Attachments and rendered results",
  worktrees: "Working copies for workers",
  adapters: "Provider adapters",
  scratch: "Threads without a folder",
  checks: "Check output",
  logs: "Logs",
};

interface Props {
  api: Pick<Api, "restoreThread" | "deleteThread" | "freeSpace" | "removeCopy" | "copyChanges">;
  load: NonNullable<Api["storage"]>;
  onThreads(): void;
  onOpenThread(id: string): void;
  /** Stands under the storage, once that is measured and has its height. */
  children?: ReactNode;
}

/** What can be freed, the working copies, and the archived threads with a way back or out. */
export function StoragePage({ api, load, onThreads, onOpenThread, children }: Props) {
  const [use, setUse] = useState<StorageUse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [freeing, setFreeing] = useState(false);
  const [asking, setAsking] = useState(false);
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

  const free = async () => {
    setFreeing(true);
    await run(api.freeSpace?.());
    setFreeing(false);
    setAsking(false);
  };
  const fromCopies = use ? use.copies.reduce((sum, copy) => sum + copy.reclaimable, 0) : 0;
  const freeable = fromCopies + (use?.unusedAdapters ?? 0);

  return (<>
    <Page title="Storage">
      {error && <ErrorText>{error}</ErrorText>}
      {!use && !error && <p role="status" className="text-sm text-muted-foreground">Measuring…</p>}
      {use && (
        <>
          <Panel className="@container gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1 basis-32 max-sm:basis-full">
                <h3 className="font-heading text-base font-semibold">{freeable > 0 ? `${size(freeable)} can be freed` : "Nothing to free"}</h3>
                <p className="text-xs text-muted-foreground">{freeable > 0
                  ? "Conversations and unsaved work stay."
                  : "Everything here is in use or needs your decision."}</p>
              </div>
              {freeable > 0 && (asking ? <div className="flex gap-2 max-sm:flex-1 max-sm:*:flex-1">
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>Cancel</Button>
                <Button size="sm" variant="destructive" disabled={busy} onClick={() => void free()}>{freeing ? "Freeing up space…" : `Remove ${size(freeable)}`}</Button>
              </div> : <Button size="sm" className="max-sm:flex-1" disabled={busy} onClick={() => setAsking(true)}>Free up space…</Button>)}
            </div>
            {asking && <ul className="flex flex-col gap-1 border-t pt-2 text-sm" aria-label="What goes">
              {fromCopies > 0 && <li className="flex justify-between gap-3">Old working copies and build files<span className="text-muted-foreground tabular-nums">{size(fromCopies)}</span></li>}
              {use.unusedAdapters > 0 && <li className="flex justify-between gap-3">Provider versions that nothing uses<span className="text-muted-foreground tabular-nums">{size(use.unusedAdapters)}</span></li>}
            </ul>}
          </Panel>
          <StorageCopies api={api} copies={use.copies} busy={busy} onOpenThread={onOpenThread} onRemove={(path) => void run(api.removeCopy?.(path))} />
          {use.archived.length > 0 && <details className="@container text-sm">
            <summary className="cursor-pointer text-muted-foreground pointer-coarse:py-2">Archived threads · {use.archived.length}</summary>
            <ul className="pt-1 flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.05]" aria-label="Archived threads">
              {use.archived.map((thread) => (
                <li key={thread.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 text-sm">
                  <div className="min-w-0 flex-1 basis-32">
                    <p className="line-clamp-2 font-medium wrap-anywhere" title={thread.title}>{thread.title}</p>
                    <p className="text-xs text-muted-foreground wrap-anywhere">
                      {[day(thread.createdAt), thread.project, size(thread.bytes)].filter(Boolean).join(" · ")}
                    </p>
                    {thread.folderMissing && <p className="text-xs text-foreground">Its folder is gone. You can still read it.</p>}
                  </div>
                  {confirming === thread.id ? (
                    <>
                      <p className="basis-full text-xs text-muted-foreground">Removes the conversation, its results and its working copies{thread.project ? "" : ", and the files it made"}. Attachments and working copies with changes stay.</p>
                      <Button variant="destructive" size="xs" disabled={busy} aria-label={`Remove ${thread.title} permanently`} onClick={() => void run(api.deleteThread?.(thread.id))}>Remove permanently</Button>
                      <Button variant="ghost" size="xs" disabled={busy} onClick={() => setConfirming(null)}>Cancel</Button>
                    </>
                  ) : (
                    <>
                      <Button variant="outline" size="xs" disabled={busy} aria-label={`Restore ${thread.title}`} onClick={() => void run(api.restoreThread?.(thread.id))}>Restore</Button>
                      <Button variant="outline" size="xs" disabled={busy} aria-label={`Remove ${thread.title}`} onClick={() => setConfirming(thread.id)}>Remove…</Button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </details>}
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">Other storage · {size(use.areas.reduce((sum, area) => sum + area.bytes, 0))}</summary>
            <p className="pt-2 font-mono text-xs text-muted-foreground wrap-anywhere">{use.folder}</p>
            <ul className="flex flex-col gap-1 pt-2" aria-label="Other storage">
              {use.areas.map((area) => (
                <li key={area.name} className="flex justify-between gap-3">
                  <span title={area.name}>{AREAS[area.name] ?? area.name}</span>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">{size(area.bytes)}</span>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </Page>
    {(use || error) && children}
  </>);
}
