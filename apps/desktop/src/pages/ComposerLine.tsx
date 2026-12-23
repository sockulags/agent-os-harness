import { type ReactNode, useEffect, useState } from "react";

import type { Api } from "@/api";

/**
 * The line under the composer for what arrives late: the provider's limit, or why the folder cannot be used.
 * It always takes the same room, so its words never move the composer or the page.
 */
export function ComposerLine({ children }: { children?: ReactNode }) {
  return <div className="flex h-7 items-center gap-2 overflow-hidden px-3 text-xs leading-3.5 text-muted-foreground">{children}</div>;
}

/** Why the thread's folder cannot be opened. Looks again when the user comes back to the window. */
export function useFolderTrouble(project: string | null, look: Api["folderTrouble"]): string | null {
  const [found, setFound] = useState<{ project: string; trouble: string | null } | null>(null);
  useEffect(() => {
    if (!project || !look) return;
    let current = true;
    const check = () => void look(project).then(
      (trouble) => { if (current) setFound({ project, trouble }); },
      // Not being able to ask says nothing about the folder.
      () => undefined,
    );
    check();
    window.addEventListener("focus", check);
    return () => {
      current = false;
      window.removeEventListener("focus", check);
    };
  }, [project, look]);
  return found && found.project === project ? found.trouble : null;
}

export function FolderTrouble({ text }: { text: string }) {
  return (
    <span role="status" aria-label="Project folder" title={text} className="line-clamp-2 min-w-0 flex-1 text-amber-800 wrap-anywhere dark:text-amber-300">
      {text}
    </span>
  );
}
