import { IconChevronRight } from "@tabler/icons-react";
import { useState } from "react";

import type { Api } from "@/api";
import { Confirm } from "@/components/confirm";
import { ErrorText, Panel } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { CopyChanges } from "@/contracts/CopyChanges";
import type { CopyState } from "@/contracts/CopyState";
import type { ThreadCopy } from "@/contracts/ThreadCopy";
import { size } from "@/lib/bytes";
import { cn, message } from "@/lib/utils";

const STATES: Record<CopyState, string> = {
  inUse: "In use",
  removable: "Archived. Everything in it is saved in Git",
  changed: "Has changes that exist only here",
  unowned: "No thread uses it. Everything in it is saved in Git",
  unknown: "May hold unsaved work",
  leftover: "Removal did not finish",
};
/** These hold, or may hold, something another thread or the user still needs. */
const ASKS: CopyState[] = ["changed", "unowned", "unknown"];

interface Props {
  api: Pick<Api, "copyChanges">;
  copies: ThreadCopy[];
  busy: boolean;
  onRemove(path: string): void;
  onOpenThread(id: string): void;
}

/** The parallel threads' working copies, each with what can be done about it. */
export function StorageCopies({ copies, ...rest }: Props) {
  const [all, setAll] = useState(false);
  if (copies.length === 0) return null;
  // The rest is in use, or goes with "Free up space".
  const asking = copies.filter((copy) => ASKS.includes(copy.state));
  const others = copies.length - asking.length;
  return (
    <Panel className="@container gap-2">
      <h3 className="font-heading text-base font-semibold">{asking.length ? "Working copies with unsaved work" : "Working copies"}</h3>
      <ul className="flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.05]" aria-label="Working copies">
        {(all ? copies : asking).map((copy) => <CopyRow key={copy.path} copy={copy} {...rest} />)}
      </ul>
      {others > 0 && <button type="button" aria-expanded={all} className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground pointer-coarse:min-h-10" onClick={() => setAll(!all)}>
        <IconChevronRight className={cn("size-3 transition-transform", all && "rotate-90")} aria-hidden />
        {all ? "Show fewer" : `Show ${others}${asking.length ? " more" : ""}`}
      </button>}
    </Panel>
  );
}

function CopyRow({ api, copy, busy, onRemove, onOpenThread }: Omit<Props, "copies"> & { copy: ThreadCopy }) {
  const [confirming, setConfirming] = useState(false);
  const [reading, setReading] = useState(false);
  const [changes, setChanges] = useState<CopyChanges | null>(null);
  const [error, setError] = useState<string | null>(null);
  const name = copy.title ?? "Copy from a deleted thread";
  const { thread } = copy;
  const showChanges = () => {
    setError(null);
    if (changes) return setChanges(null);
    if (reading) return;
    if (!api.copyChanges) return setError("Cannot check this copy for unsaved work.");
    setReading(true);
    void api.copyChanges(copy.path).then(setChanges, (failure: unknown) => setError(message(failure)))
      .finally(() => setReading(false));
  };
  const confirm = () => {
    setConfirming(true);
    if (!changes) showChanges();
  };
  const lost = changes && [changes.files.length && `${changes.files.length} ${changes.files.length === 1 ? "file" : "files"}`, changes.commits.length && `${changes.commits.length} ${changes.commits.length === 1 ? "commit" : "commits"}`].filter(Boolean);
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 text-sm">
      <div className="min-w-0 flex-1 basis-32">
        <p className="line-clamp-2 font-medium wrap-anywhere" title={copy.path}>{name}</p>
        <p className="text-xs text-muted-foreground wrap-anywhere">{[size(copy.bytes), STATES[copy.state]].filter(Boolean).join(" · ")}</p>
      </div>
      {reading && <p role="status" className="basis-full">Checking for unsaved work…</p>}
      {confirming && !reading && <p className="basis-full font-medium">{lost?.length ? `${lost.join(" and ")} that exist only here disappear.` : "What exists only here disappears."}</p>}
      <div className={cn("flex flex-wrap items-center gap-2 max-sm:basis-full", confirming && "basis-full sm:justify-end")}>
        {copy.state === "inUse" && thread && (
          <Button variant="outline" size="xs" aria-label={`Open ${name}`} onClick={() => onOpenThread(thread)}>Open thread</Button>
        )}
        {(copy.state === "changed" || copy.state === "unknown") && !confirming && (
          <Button variant="outline" size="xs" disabled={reading} aria-expanded={changes !== null} aria-label={`Show changes in ${name}`} onClick={showChanges}>{changes ? "Hide changes" : "Show changes"}</Button>
        )}
        {copy.state !== "inUse" && (confirming ? (
          reading ? <Button size="xs" variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
            : <Confirm busy={busy} label="Remove permanently" name={`Remove the copy of ${name} permanently`} onYes={() => onRemove(copy.path)} onNo={() => setConfirming(false)} />
        ) : (
          <Button variant="outline" size="xs" disabled={busy} aria-label={`Remove the copy of ${name}`}
            onClick={() => ASKS.includes(copy.state) ? confirm() : onRemove(copy.path)}>{ASKS.includes(copy.state) ? "Remove…" : "Remove"}</Button>
        ))}
      </div>
      {error && <div className="basis-full"><ErrorText>{error}</ErrorText></div>}
      {changes && (
        <div className="flex max-h-48 basis-full flex-col gap-2 overflow-y-auto text-xs text-muted-foreground" role="region" tabIndex={0} aria-label={`Changes in ${name}`}>
          <Lines title="Files that are not saved in Git" lines={changes.files.map(fileLine)} />
          <Lines title="Commits that exist only here" lines={changes.commits} />
          <Lines title="Also" lines={changes.notes} />
          <p className="wrap-anywhere">{copy.path}</p>
        </div>
      )}
    </li>
  );
}

const GIT: Record<string, string> = { A: "New", "?": "New", "!": "Ignored", D: "Deleted", R: "Renamed", M: "Changed" };

/** Git's `?? a.ts` in words. */
const fileLine = (line: string) => {
  const [, code, path] = /^\s*([A-Z?!]{1,2})\s+(.+)$/.exec(line) ?? [];
  const word = code && GIT[code[0]!];
  return word ? `${word}: ${path}` : line;
};

function Lines({ title, lines }: { title: string; lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <div>
      <p className="font-medium">{title}</p>
      <pre className="font-mono whitespace-pre-wrap wrap-anywhere">{lines.join("\n")}</pre>
    </div>
  );
}
