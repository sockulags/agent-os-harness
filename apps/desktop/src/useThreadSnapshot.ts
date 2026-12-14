import { useState, useEffect, useRef } from "react";
import type { Api } from "./api";
import { refreshQueue, reuseHistory } from "./threadRefresh";
import { read, write } from "./pages/localDraft";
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
  useEffect(() => {
    if (!openId) return;
    const load = refreshQueue(
      () => api.threadView(openId),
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
        if (read("harness.lastThread") === openId && !view) setPage({ kind: "new" });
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
