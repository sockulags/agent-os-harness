import { type ReactNode, useEffect, useState } from "react";

import { IconFolderOff } from "@tabler/icons-react";

import type { Api } from "@/api";

/**
 * The line under the composer for what arrives late: the provider's limit.
 * Reserve space unless the phone keyboard is open and there is no notice.
 */
export function ComposerLine({ children }: { children?: ReactNode }) {
  return <div className="composer-notice flex h-7 pointer-coarse:h-9 items-center gap-2 px-3 text-xs leading-3.5 text-muted-foreground">{children}</div>;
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

/** Stands where the message field does, since nothing can be sent. It takes exactly the field's room, so nothing moves when it comes. */
export function FolderTrouble({ text, project }: { text: string; project: string | null }) {
  const name = project?.split(/[\\/]/).filter(Boolean).at(-1);
  const [what, ...rest] = (project && name ? text.replace(project, name) : text).split(/(?<=\.) /);
  return (
    <div role="status" aria-label="Project folder" title={text} className="absolute inset-0 flex items-center gap-3 px-4 text-sm leading-snug max-sm:text-[0.8125rem] max-sm:leading-4">
      <IconFolderOff className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      <p className="line-clamp-3 min-w-0 wrap-anywhere"><span className="font-medium">{what}</span>{rest.length > 0 && <span className="text-muted-foreground"> {rest.at(-1)}</span>}</p>
    </div>
  );
}
