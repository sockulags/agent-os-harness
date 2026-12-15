import { useCallback, useState, useEffect, useLayoutEffect, useRef } from "react";
import type { Api } from "./api";
import { refreshQueue, reuseHistory } from "./threadRefresh";
import { write } from "./pages/localDraft";
import type { ThreadView } from "./contracts/ThreadView";
import type { Launch, LaunchHandle } from "./pages/LaunchSurface";

export type Main = { kind: "new" } | { kind: "thread"; id: string };

export function useThreadSnapshot(api: Api, initial: Main, setError: (message: string) => void) {
  const [page, setPage] = useState<Main>(initial);
  const [view, setView] = useState<ThreadView | null>(null);
  // Keep the displayed page and its actions together until the next thread is ready.
  const [pendingId, setPendingId] = useState<string | null>(null);
  const surface = useRef<LaunchHandle>(null);
  const launch = useRef<(Launch & { id?: string }) | null>(null);
  const [focusThread, setFocusThread] = useState<string | null>(null);
  useEffect(() => {
    if (page.kind === "thread" && view?.meta.id !== page.id) return;
    write("harness.lastThread", page.kind === "thread" ? page.id : "");
  }, [page, view?.meta.id]);
  const reload = useRef<{ id: string; load(): void } | null>(null);
  const openId = pendingId ?? (page.kind === "thread" ? page.id : null);
  useLayoutEffect(() => {
    if (!openId) return;
    let hasView = view !== null;
    const load = refreshQueue(
      async () => {
        const loaded = await api.threadView(openId);
        if (loaded.meta.id !== openId) throw new Error("The requested thread did not match the loaded thread.");
        return loaded;
      },
      loaded => {
        if (launch.current?.id === openId) {
          if (launch.current.focused()) setFocusThread(openId);
          launch.current = null;
          surface.current?.clear();
        }
        if (loaded.meta.archived) {
          setPage({ kind: "new" });
          setView(null);
        } else {
          hasView = true;
          setView(known => reuseHistory(known, loaded));
          setPage(shown => shown.kind === "thread" && shown.id === openId ? shown : { kind: "thread", id: openId });
        }
        setPendingId(null);
      },
      failure => {
        if (launch.current?.id === openId) {
          launch.current = null;
          surface.current?.clear();
          setPage({ kind: "new" });
        }
        setPendingId(null);
        if (!hasView) setPage({ kind: "new" });
        setError(failure instanceof Error ? failure.message : String(failure));
      },
    );
    reload.current = { id: openId, load };
    load();
    return () => {
      reload.current = null;
      load.cancel();
    };
  }, [api, openId]);

  return { page, setPage, view, setView, pendingId, setPendingId, surface, launch, focusThread, setFocusThread, openId, reload };
}

// Launches may finish after a notification or sidebar click has selected a different thread.
export function useRerun(api: Api) {
  const navigation = useRef(0);
  const pending = useRef(new Set<string>());
  const rerun = useCallback(async (
    id: string, refreshList: () => void, open: (id: string) => void, fail: (message: string) => void,
  ) => {
    if (pending.current.has(id)) return;
    pending.current.add(id);
    const request = ++navigation.current;
    try {
      const started = await api.rerunThread(id);
      refreshList();
      if (request === navigation.current) open(started);
    } catch (failure) {
      if (request === navigation.current) fail(failure instanceof Error ? failure.message : String(failure));
    } finally {
      pending.current.delete(id);
    }
  }, [api]);
  return { navigation, rerun };
}
