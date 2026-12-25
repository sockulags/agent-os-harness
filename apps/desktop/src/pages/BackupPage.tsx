import { useState } from "react";

import type { BackupApi } from "@/api";
import { ErrorText, Page, Panel } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { BackupCheck } from "@/contracts/BackupCheck";
import type { BackupSaved } from "@/contracts/BackupSaved";
import type { LeftOut } from "@/contracts/LeftOut";
import { size } from "@/lib/bytes";
import { message } from "@/lib/utils";
import { BackupImport } from "./BackupImport";

function Folders({ label, folders }: { label: string; folders: LeftOut[] }) {
  return (
    <ul aria-label={label} className="flex max-h-48 flex-col gap-1.5 overflow-y-auto">
      {folders.map(({ title, path }) => (
        <li key={path}>
          <p className="text-sm">{title}</p>
          <p className="font-mono text-xs text-muted-foreground wrap-anywhere">{path}</p>
        </li>
      ))}
    </ul>
  );
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** One file with the user's own data, and the way back from it. */
export function BackupPage({ backup, onThreads }: { backup: BackupApi; onThreads(): void }) {
  const [check, setCheck] = useState<BackupCheck | null>(null);
  const [saved, setSaved] = useState<BackupSaved | null>(null);
  const [busy, setBusy] = useState<"checking" | "saving" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const run = async (kind: "checking" | "saving", work: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    try {
      await work();
    } catch (failure) {
      setError(message(failure));
    }
    setBusy(null);
  };
  const prepare = () => run("checking", async () => {
    setSaved(null);
    setCheck(await backup.check());
  });
  const save = () => run("saving", async () => {
    const done = await backup.save();
    if (!done) return;
    setSaved(done);
    setCheck(null);
  });

  return (
    <Page title="Backup" description="Save your Harness data as one file, and import it on another computer or after a disk failure.">
      <Panel className="gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1 basis-56">
            <h3 className="font-heading text-base font-semibold">Export</h3>
            <p className="text-xs text-muted-foreground">Conversations, attachments, settings, preferences, skills, schedules and folder decisions. Threads can keep running.</p>
          </div>
          {!check && <Button size="sm" disabled={busy !== null || importing} onClick={() => void prepare()}>{busy === "checking" ? "Checking…" : "Export…"}</Button>}
        </div>
        {check && (
          <div role="group" aria-label="Before you export" className="flex flex-col gap-3">
            <p className="text-sm"><strong>The file is not encrypted.</strong> It holds your conversations and settings, and may hold passwords and keys from your MCP servers. Keep it where only you can read it.</p>
            <p className="text-xs text-muted-foreground">Not included: projects’ names, repositories and memory, threads’ folders, working copies, provider sign-ins, paired phones, watched pull requests, token use, logs and provider versions.</p>
            {check.unsaved.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <p className="text-sm text-amber-800 dark:text-amber-300">{plural(check.unsaved.length, "working copy has", "working copies have")} changes that exist only there. Commit and push them first if you want to keep them.</p>
                <Folders label="Working copies with changes" folders={check.unsaved} />
              </div>
            )}
            {check.loose.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <p className="text-sm text-amber-800 dark:text-amber-300">Files made in threads without a folder are not included. Copy the ones you want to keep.</p>
                <Folders label="Folders of threads without a folder" folders={check.loose} />
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={busy !== null} onClick={() => void save()}>{busy === "saving" ? "Exporting…" : "Choose where to save"}</Button>
              <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => setCheck(null)}>Cancel</Button>
            </div>
          </div>
        )}
        {error && <ErrorText>{error}</ErrorText>}
        <div role="status">
          {saved && (
            <div className="flex flex-col gap-1.5 text-sm">
              <p className="wrap-anywhere">Saved {plural(saved.conversations, "conversation", "conversations")} and your other data ({size(saved.bytes)}) in {saved.path}.</p>
              {saved.skipped.length > 0 && (
                <>
                  <p className="text-amber-800 dark:text-amber-300">Some things are missing from the file:</p>
                  <ul className="max-h-48 list-disc overflow-y-auto pl-5 text-xs wrap-anywhere">{saved.skipped.map((line) => <li key={line}>{line}</li>)}</ul>
                </>
              )}
            </div>
          )}
        </div>
      </Panel>
      <BackupImport backup={backup} disabled={busy !== null} onOpen={setImporting} onThreads={onThreads} />
    </Page>
  );
}
