import { IconTrash } from "@tabler/icons-react";
import { type ReactNode, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { message } from "@/lib/utils";

export const iconButton = "grid size-6 pointer-coarse:size-10 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground [&_svg]:size-3.5";

/** With a mouse, what changes a row comes when the pointer or the keyboard is on it; on a phone, after Edit. */
export const rowButton = `${iconButton} pointer-coarse:hidden pointer-coarse:[[data-edit]_&]:grid pointer-fine:opacity-0 [li:focus-within_&]:opacity-100 [li:hover_&]:opacity-100`;

/** Runs one change at a time and keeps its error beside what was changed. */
export function useChange() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: Promise<void> | undefined) => {
    setBusy(true);
    setError(null);
    try {
      await work;
      return true;
    } catch (failure) {
      setError(message(failure));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/** Asks once more before something goes. */
export function Remove({ name, busy, label = "Remove", onRemove }: { name: string; busy: boolean; label?: string; onRemove(): void }) {
  const [sure, setSure] = useState(false);
  // It takes the place of the button that asked, so the second half of a double click must not reach it.
  const since = useRef(0);
  return sure
    ? <Button variant="destructive" size="xs" disabled={busy} autoFocus aria-label={`Confirm: ${label.toLowerCase()} ${name}`} onBlur={() => setSure(false)} onClick={(event) => { if (event.detail === 0 || performance.now() - since.current > 500) onRemove(); }}>{label}</Button>
    : <button type="button" disabled={busy} className={rowButton} aria-label={`${label} ${name}`} title={label} onClick={() => { since.current = performance.now(); setSure(true); }}><IconTrash /></button>;
}

export function Part({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-1">
      <div className="flex min-h-7 items-center justify-between pr-0.5 pl-2.5 pointer-coarse:-mr-1.5 pointer-coarse:pr-0">
        <h3 className="text-sm font-medium">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A folder on this computer, rather than a name on GitHub. */
export const isPath = (text: string) => /^(~|[\\/]|[a-z]:)/i.test(text);
