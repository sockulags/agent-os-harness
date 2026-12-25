import { useEffect, useMemo, useState } from "react";

import type { Api } from "@/api";
import type { ProjectList } from "@/contracts/ProjectList";
import { message } from "@/lib/utils";
import { refreshQueue } from "@/threadRefresh";

const NONE: ProjectList = { projects: [], turnLimit: 0 };

/** The open projects, or null until they are known. */
export function useProjects(api: Api, fail: (message: string) => void) {
  const [list, setList] = useState<ProjectList | null>(api.listProjects ? null : NONE);
  const refresh = useMemo(() => refreshQueue(
    () => api.listProjects?.() ?? Promise.resolve(NONE),
    setList,
    (failure) => {
      // Without projects their threads show in the ordinary list, so nothing is lost from view.
      setList((known) => known ?? NONE);
      fail(message(failure));
    },
  ), [api, fail]);
  useEffect(() => {
    refresh();
    return refresh.cancel;
  }, [refresh]);
  useEffect(() => api.onProjectsChanged?.(refresh), [api, refresh]);
  useEffect(() => api.onReconnect?.(refresh), [api, refresh]);
  return { list, refresh };
}
