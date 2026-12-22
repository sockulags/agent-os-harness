import { useCallback, useEffect, useState } from "react";
import { IconX } from "@tabler/icons-react";

import type { Api } from "@/api";
import { Button } from "@/components/ui/button";
import type { AppHealth } from "@/contracts/AppHealth";
import { message } from "@/lib/utils";

/** What Harness could not do at its start. A release build shows it nowhere else. */
export function HealthNotice({ api }: { api: Pick<Api, "appHealth" | "openLogs"> }) {
  const [health, setHealth] = useState<AppHealth | null>(null);
  const [closed, setClosed] = useState("");
  const [note, setNote] = useState("");
  const { appHealth, openLogs } = api;
  const load = useCallback(() => {
    appHealth?.().then(setHealth, () => undefined);
  }, [appHealth]);
  useEffect(() => {
    load();
    // A mended file clears its problem when the user comes back to the window.
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);
  const problems = health?.problems ?? [];
  if (!health || !problems.length || closed === problems.join("\n")) return null;
  return (
    <div role="alert" className="relative z-10 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-amber-600/25 bg-amber-500/10 px-4 py-2 text-sm">
      <div className="min-w-0 flex-1 basis-72 wrap-anywhere">
        {problems.map((problem) => <p key={problem}>{problem}</p>)}
      </div>
      <Button variant="outline" size="xs" onClick={() => {
        navigator.clipboard.writeText(health.diagnostics).then(
          () => setNote("Copied"),
          (failure: unknown) => setNote(message(failure)),
        );
      }}>Copy diagnostics</Button>
      {openLogs && <Button variant="outline" size="xs" onClick={() => {
        openLogs().catch((failure: unknown) => setNote(message(failure)));
      }}>Open logs</Button>}
      <span role="status" className="text-xs text-muted-foreground empty:hidden">{note}</span>
      <Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={() => setClosed(problems.join("\n"))}><IconX /></Button>
    </div>
  );
}

export interface Archived {
  id: string;
  title: string;
}

/** Archiving takes one click, so taking it back does too. It stays until used, closed or replaced. */
export function ArchivedNotice({ thread, onUndo, onClose }: { thread: Archived | null; onUndo(id: string): void; onClose(): void }) {
  return (
    <div role="status" className="pointer-events-none absolute inset-x-0 bottom-4 z-40 flex justify-center px-4">
      {thread && (
        <div className="pointer-events-auto flex max-w-md min-w-0 items-center gap-2 rounded-xl border bg-popover py-1.5 pr-1.5 pl-3 text-sm shadow-lg">
          <span className="min-w-0 truncate">Archived “{thread.title}”</span>
          <Button variant="outline" size="xs" onClick={() => onUndo(thread.id)}>Undo</Button>
          <Button variant="ghost" size="icon-xs" aria-label="Close" onClick={onClose}><IconX /></Button>
        </div>
      )}
    </div>
  );
}
