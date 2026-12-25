import { type ReactNode, useState } from "react";

import { message } from "@/lib/utils";

export const iconButton = "grid size-6 pointer-coarse:size-10 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground [&_svg]:size-3.5";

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

export function Part({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-1">
      <div className="flex min-h-7 items-center justify-between px-2.5">
        <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}
