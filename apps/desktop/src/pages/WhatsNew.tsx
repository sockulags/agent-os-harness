import { useEffect, useState } from "react";

import changelog from "../../../../CHANGELOG.md?raw";
import { Markdown } from "@/components/markdown";
import { releases } from "@/lib/changelog";

const RELEASES = releases(changelog);

/** What changed in each version. It ships with the app, so it also reads offline. */
export function WhatsNew({ version }: { version: string | null }) {
  // The notes are only drawn once they are asked for.
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="w-fit cursor-pointer rounded-lg py-1 text-sm font-medium select-none">What’s new</summary>
      {open && (
        <ol className="mt-1 flex max-h-96 flex-col gap-4 overflow-y-auto text-sm" tabIndex={0} aria-label="Changes by version">
          {RELEASES.map((release) => (
            <li key={release.version} className="flex flex-col gap-1">
              <h4 className="font-medium">
                {release.version}
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  {release.date}{release.version === version && " · Installed"}
                </span>
              </h4>
              <Markdown text={release.notes} />
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}

/** What a downloaded update changes, before the restart that installs it. Older releases have no notes. */
export function UpdateNotes({ version, load }: { version: string; load(): Promise<string | null> }) {
  const [notes, setNotes] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    load().then((found) => { if (active) setNotes(found); }, () => undefined);
    return () => { active = false; };
  }, [load]);
  if (!notes) return null;
  return (
    <section aria-label={`New in ${version}`} className="flex max-h-72 flex-col gap-1 overflow-y-auto rounded-xl bg-muted/50 px-3 py-2 text-sm" tabIndex={0}>
      <h4 className="font-medium">New in {version}</h4>
      <Markdown text={notes} />
    </section>
  );
}
