import { useEffect, useState } from "react";

import type { Api } from "@/api";

/** Says why a thread can only be read when its folder is not on this computer. */
export function MissingFolder({ project, list }: { project: string | null; list?: Api["listFolders"] }) {
  const [missing, setMissing] = useState<string | null>(null);
  useEffect(() => {
    if (!project || !list) return;
    let current = true;
    list(project).then(() => current && setMissing(null), () => current && setMissing(project));
    return () => { current = false; };
  }, [project, list]);
  if (!project || missing !== project) return null;
  return (
    <p role="status" className="px-3 text-sm text-amber-800 wrap-anywhere dark:text-amber-300">
      This thread’s folder is not on this computer: {project}. You can read the thread. To continue it, put the project back there.
    </p>
  );
}
