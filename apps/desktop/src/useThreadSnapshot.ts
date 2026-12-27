import { message } from "@/lib/utils";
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
  /** The thread that could not be opened. Its place stays, with a way to try again. */
  const [failed, setFailed] = useState<{ id: string; why: string } | null>(null);
  const reload = useRef<{ id: string; load(): void; cancel(): void } | null>(null);
  const openId = pendingId ?? (page.kind === "thread" ? page.id : null);
  function watch(id: string | null) {
    if ((reload.current?.id ?? null) === id) return;
    reload.current?.cancel();
    reload.current = null;
    setFailed(null);
    if (!id) return;
    let shownId = view?.meta.id;
    const load = refreshQueue(
      async () => {
        const loaded = await api.threadView(id);
        if (loaded.meta.id !== id) throw new Error("The requested thread did not match the loaded thread.");
        return loaded;
      },
      loaded => {
        if (launch.current?.id === id) {
          if (launch.current.focused()) setFocusThread(id);
          launch.current = null;
          surface.current?.clear();
        }
        if (loaded.meta.archived) {
          setPage({ kind: "new" });
          setView(null);
        } else {
          shownId = id;
          setView(known => reuseHistory(known, loaded));
          setPage(shown => shown.kind === "thread" && shown.id === id ? shown : { kind: "thread", id });
        }
        setPendingId(null);
        setFailed(null);
      },
      failure => {
        const launched = launch.current?.id === id;
        setPendingId(null);
        if (launched) {
          launch.current = null;
          surface.current?.clear();
          setPage({ kind: "new" });
        } else if (!shownId && initial.kind === "thread" && initial.id === id) {
          setPage({ kind: "new" });
        } else if (shownId !== id) {
          setPage(shown => shown.kind === "thread" && shown.id === id ? shown : { kind: "thread", id });
          setFailed({ id, why: message(failure) });
          return;
        }
        setError(message(failure));
      },
    );
    reload.current = { id, load, cancel: load.cancel };
    load();
  }

  // Start IPC before the pending render. A fast read can publish both states in the same commit.
  function selectThread(id: string | null) {
    setPendingId(page.kind === "thread" && page.id === id ? null : id);
    watch(id);
  }

  // `watch` compares ids itself and must see the view of the render that selected the thread.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  useLayoutEffect(() => () => watch(null), [api]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  useLayoutEffect(() => { watch(openId); }, [api, openId, page]);

  const shown = view?.meta.id;
  const loadEarlier = useCallback((from: number, worker?: string) => {
    const open = reload.current;
    if (open && open.id === shown && api.wantHistory?.(open.id, from, worker)) open.load();
  }, [api, shown]);

  return { loadEarlier, page, setPage, view, setView, pendingId, setPendingId, selectThread, surface, launch, focusThread, setFocusThread, openId, reload, failed };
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
      if (request === navigation.current) fail(message(failure));
    } finally {
      pending.current.delete(id);
    }
  }, [api]);
  return { navigation, rerun };
}
