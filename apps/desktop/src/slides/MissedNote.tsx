import { IconX } from "@tabler/icons-react";

import { Button } from "@/components/ui/button";

export interface Missed { path: string; list: string[] }

/** What a PowerPoint file had that its slides do not. Shown once, right after they were made. */
export function MissedNote({ list, close }: { list: string[]; close(): void }) {
  if (!list.length) return null;
  return (
    <section aria-label="Could not be brought along" className="mx-4 mb-2 flex shrink-0 items-start gap-2 rounded-lg bg-muted/60 py-2 pr-1 pl-3 text-[13px]">
      <div className="min-w-0 flex-1">
        <h4 className="font-medium">Could not be brought along</h4>
        <ul className="mt-1 max-h-32 overflow-y-auto text-muted-foreground">
          {list.map((one) => <li key={one} className="wrap-anywhere">{one}</li>)}
        </ul>
      </div>
      <Button variant="ghost" size="sm" className="size-7 shrink-0 p-0 text-muted-foreground pointer-coarse:size-10" aria-label="Close this list" title="Close" onClick={close}><IconX className="size-4" /></Button>
    </section>
  );
}
