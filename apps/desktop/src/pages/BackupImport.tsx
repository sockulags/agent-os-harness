import { useEffect, useRef, useState } from "react";

import type { BackupApi } from "@/api";
import { ErrorText, Panel } from "@/components/page";
import { Segmented } from "@/components/segmented";
import { Button } from "@/components/ui/button";
import type { ImportChoices } from "@/contracts/ImportChoices";
import type { ImportDone } from "@/contracts/ImportDone";
import type { ImportPreview } from "@/contracts/ImportPreview";
import { message } from "@/lib/utils";

const KEEP: ImportChoices = { settings: false, guarded: false, preferences: false, schedules: false, skills: false };
type Part = Exclude<keyof ImportChoices, "guarded">;

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function Row({ title, text, names, choice, onChoice, disabled }: {
  title: string;
  text: string;
  names?: string[];
  /** Whether the backup's version is chosen; missing when there is nothing to choose. */
  choice?: boolean;
  onChoice(backup: boolean): void;
  disabled: boolean;
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{text}</p>
        {names && names.length > 0 && <p className="max-h-24 overflow-y-auto text-xs wrap-anywhere">{names.join(", ")}</p>}
      </div>
      {choice !== undefined && (
        <Segmented label={title} value={choice ? "backup" : "here"} disabled={disabled}
          options={[["here", "Keep this computer’s"], ["backup", "Use the backup’s"]]} onChange={(value) => onChoice(value === "backup")} />
      )}
    </li>
  );
}

/** Shows what a checked backup would bring before anything changes. */
export function BackupImport({ backup, disabled, onOpen, onThreads }: { backup: BackupApi; disabled: boolean; onOpen(open: boolean): void; onThreads(): void }) {
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [choices, setChoices] = useState(KEEP);
  const [done, setDone] = useState<ImportDone | null>(null);
  const [busy, setBusy] = useState<"opening" | "importing" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const shown = useRef(true);
  // The unpacked backup is removed when the page closes without an import.
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      void backup.cancel().catch(() => undefined);
    };
  }, [backup]);
  useEffect(() => { if (preview) heading.current?.focus(); }, [preview]);

  const show = (next: ImportPreview | null) => {
    setPreview(next);
    onOpen(next !== null);
  };
  const open = async () => {
    setBusy("opening");
    setError(null);
    setDone(null);
    try {
      const found = await backup.open();
      // The page closed while the file was being checked.
      if (!shown.current) return void backup.cancel();
      setChoices(KEEP);
      if (found) show(found);
    } catch (failure) {
      setError(message(failure));
    }
    setBusy(null);
  };
  const cancel = () => {
    setError(null);
    show(null);
    void backup.cancel().catch((failure: unknown) => setError(message(failure)));
  };
  const bring = async () => {
    setBusy("importing");
    setError(null);
    try {
      setDone(await backup.import(choices));
      show(null);
    } catch (failure) {
      setError(message(failure));
    }
    onThreads();
    setBusy(null);
  };
  const choose = (part: Part) => (chosen: boolean) => setChoices((now) => ({ ...now, [part]: chosen }));
  const named = (part: "schedules" | "skills", title: string, added: string) => {
    const { new: fresh, different } = preview![part];
    if (fresh.length + different.length === 0) return null;
    return (
      <>
        {fresh.length > 0 && <Row title={`New ${title}`} text={added} names={fresh} disabled={busy !== null} onChoice={() => undefined} />}
        {different.length > 0 && <Row title={`Different ${title}`} text="Both have these, and they differ." names={different} choice={choices[part]} onChoice={choose(part)} disabled={busy !== null} />}
      </>
    );
  };

  return (
    <Panel className="gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 basis-56">
          <h3 ref={heading} tabIndex={-1} className="font-heading text-base font-semibold outline-none">{preview ? "What to import" : "Import"}</h3>
          <p className="text-xs text-muted-foreground wrap-anywhere">{preview
            ? `${preview.file} · saved ${preview.createdAt.slice(0, 10)} with Harness ${preview.harnessVersion}`
            : "Adds what is missing here. You see what the backup holds before anything changes."}</p>
        </div>
        {!preview && <Button size="sm" variant="outline" disabled={disabled || busy !== null} onClick={() => void open()}>{busy === "opening" ? "Checking the backup…" : "Import…"}</Button>}
      </div>
      {preview && (
        <>
          <p className="text-sm">Import only a backup you made yourself. Its conversations, skills and preferences guide your agents.</p>
          <ul aria-label="What to import" className="flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.05]">
            <Row title="Conversations" disabled={busy !== null} onChoice={() => undefined} text={[
              preview.newConversations > 0 ? `${plural(preview.newConversations, "new conversation is", "new conversations are")} added.` : "No new conversations.",
              preview.keptConversations > 0 ? `${plural(preview.keptConversations, "is", "are")} here already and ${preview.keptConversations === 1 ? "stays" : "stay"} as ${preview.keptConversations === 1 ? "it is" : "they are"}.` : "",
              preview.loweredTrust > 0 ? `${plural(preview.loweredTrust, "asks", "ask")} for approval more often than before, as new threads do here.` : "",
            ].filter(Boolean).join(" ")} />
            {preview.settings !== "nothing" && <Row title="Settings" disabled={busy !== null} text={preview.settings === "new" ? "Added, since this computer uses the defaults." : "This computer has other settings."}
              choice={preview.settings === "different" ? choices.settings : undefined} onChoice={choose("settings")} />}
            {preview.preferences !== "nothing" && <Row title="Preferences" disabled={busy !== null} text={preview.preferences === "new" ? "Added. This computer has none." : "This computer has another text."}
              choice={preview.preferences === "different" ? choices.preferences : undefined} onChoice={choose("preferences")} />}
            {named("schedules", "schedules", "Added, but off. Turn them on under Automation.")}
            {named("skills", "skills", "Added. Agents can use the ones that were on.")}
          </ul>
          {preview.preferencesText && (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">Show the backup’s preferences</summary>
              <pre className="mt-2 max-h-60 overflow-auto rounded-xl bg-foreground/5 p-3 text-xs whitespace-pre-wrap wrap-anywhere">{preview.preferencesText}</pre>
            </details>
          )}
          {preview.missingFolders.length > 0 && (
            <div className="flex flex-col gap-1">
              <p className="text-sm text-amber-800 dark:text-amber-300">These project folders are not on this computer. You can read their threads. To continue one, put the project at the same path.</p>
              <ul aria-label="Missing project folders" className="max-h-32 overflow-y-auto font-mono text-xs">{preview.missingFolders.map((path) => <li key={path} className="wrap-anywhere">{path}</li>)}</ul>
            </div>
          )}
          {preview.guarded.length > 0 && (
            <fieldset className="flex flex-col gap-2 rounded-xl border border-amber-700/30 p-3 dark:border-amber-300/30" disabled={busy !== null}>
              <legend className="px-1 text-sm font-medium">Settings that need your approval</legend>
              <p className="text-xs text-muted-foreground">These decide what agents may do and which programs start. They stay as they are here unless you approve them.</p>
              <ul className="flex max-h-80 flex-col gap-3 overflow-y-auto">
                {preview.guarded.map(({ key, here, backup: theirs }) => (
                  <li key={key} className="text-xs">
                    <p className="font-mono font-medium wrap-anywhere">{key}</p>
                    <dl className="grid gap-x-3 gap-y-1 pt-1 sm:grid-cols-2">
                      <div><dt className="text-muted-foreground">This computer</dt><dd className="whitespace-pre-wrap wrap-anywhere">{here}</dd></div>
                      <div><dt className="text-muted-foreground">Backup</dt><dd className="whitespace-pre-wrap wrap-anywhere">{theirs}</dd></div>
                    </dl>
                  </li>
                ))}
              </ul>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={choices.guarded}
                  onChange={({ target: { checked } }) => setChoices((now) => ({ ...now, guarded: checked }))} />
                I have read these. Use the backup’s values.
              </label>
            </fieldset>
          )}
          {preview.approvedProjects > 0 && <p className="text-xs text-muted-foreground">Approvals of projects’ MCP servers are not imported. Harness asks again.</p>}
          <p className="text-xs text-muted-foreground">Files that are replaced are kept in a folder that you see afterwards.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy !== null} onClick={() => void bring()}>{busy === "importing" ? "Importing…" : "Import"}</Button>
            <Button size="sm" variant="ghost" disabled={busy !== null} onClick={cancel}>Cancel</Button>
          </div>
        </>
      )}
      {error && <ErrorText>{error}</ErrorText>}
      <div role="status">
        {done && (
          <div className="flex flex-col gap-1.5 text-sm wrap-anywhere">
            <p>Import finished. {plural(done.conversations, "conversation", "conversations")} added. Restart Harness to use every imported setting.</p>
            {done.oldFiles && <p className="text-xs text-muted-foreground">The files from before are in {done.oldFiles}.</p>}
            {done.notes.length > 0 && <ul className="list-disc pl-5 text-xs">{done.notes.map((note) => <li key={note}>{note}</li>)}</ul>}
          </div>
        )}
      </div>
    </Panel>
  );
}
