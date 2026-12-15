import { useEffect, useRef, useState } from "react";
import type { Api } from "./api";
import type { SettingsSection } from "./components/settings-dialog";
import type { ThreadActions } from "./components/sidebar";
import type { ThreadView } from "./contracts/ThreadView";
import { clearNew } from "./pages/composeState";
import { write, read } from "./pages/localDraft";
import { refreshQueue, reuseHistory } from "./threadRefresh";

type Main = { kind: "new" } | { kind: "thread"; id: string };
/** What opens first: the start page, a thread, or a section of the settings dialog over the start page. */
export type Page = Main | { kind: SettingsSection };
export const isSection = (page: Page): page is { kind: SettingsSection } => page.kind !== "new" && page.kind !== "thread";

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export function useThreadNavigation(
  api: Api, initial: Page, restore: boolean, refreshList: () => void,
  setError: (error: string | null) => void, setMission: (value: null) => void,
  setDialog: (section: SettingsSection | null) => void, setDrawer: (value: boolean) => void,
) {
  const [page, setPage] = useState<Main>(isSection(initial) ? { kind: "new" } : initial);
  const [view, setView] = useState<ThreadView | null>(null);
  // Keep the displayed page and its actions together until the next thread is ready.
  const [pendingId, setPendingId] = useState<string | null>(null);

  useEffect(() => {
    if (page.kind === "thread" && view?.meta.id !== page.id) return;
    write("harness.lastThread", page.kind === "thread" ? page.id : "");
  }, [page, view?.meta.id]);
  const reload = useRef<{ id: string; load(): void } | null>(null);
  const openId = pendingId ?? (page.kind === "thread" ? page.id : null);
  useEffect(() => {
    if (!openId) return;
    let hasView = view !== null;
    const load = refreshQueue(
      async () => {
        const loaded = await api.threadView(openId);
        if (loaded.meta.id !== openId) throw new Error("The requested thread did not match the loaded thread.");
        return loaded;
      },
      loaded => {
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
        setPendingId(null);
        if (!hasView) setPage({ kind: "new" });
        setError(message(failure));
      },
    );
    reload.current = { id: openId, load };
    load();
    const stop = api.onThreadChanged(id => {
      if (id === openId) load();
    });
    return () => {
      reload.current = null;
      load.cancel();
      stop();
    };
  }, [api, openId]);

  // A launch still adds its thread to the list after the user navigates elsewhere.
  const navigation = useRef(0);
  const invalidate = () => ++navigation.current;
  const open = (next: Page) => {
    invalidate();
    setMission(null);
    setDrawer(false);
    setError(null);
    if (isSection(next)) {
      setDialog(next.kind);
      return;
    }
    setDialog(null);
    if (next.kind === "thread" && page.kind === "thread" && view) {
      setPendingId(next.id === page.id ? null : next.id);
      return;
    }
    setPendingId(null);
    setView(null);
    setPage(next);
  };
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => api.onOpenThread((id) => openRef.current({ kind: "thread", id })), [api]);


  const launching = useRef(new Set<string | null>());
  const [starting, setStarting] = useState(false);
  async function launch(source: string | null, create: () => Promise<string>) {
    if (launching.current.has(source)) return;
    launching.current.add(source);
    if (source === null) setStarting(true);
    setError(null);
    const selected = invalidate();
    try {
      const id = await create();
      refreshList();
      if (selected === navigation.current) openRef.current({ kind: "thread", id });
    } catch (failure) {
      if (selected === navigation.current) setError(message(failure));
    } finally {
      launching.current.delete(source);
      if (source === null) setStarting(false);
    }
  }

  const start = (...[provider, project, text, choice, attachments]: Parameters<Api["startThread"]>) =>
    launch(null, async () => {
      const original = read("harness.new.draft");
      const id = await (attachments?.length
        ? api.startThread(provider, project, text, choice, attachments)
        : api.startThread(provider, project, text, choice));
      if (restore) clearNew(original);
      return id;
    });

  const act = (run: Promise<void>) =>
    run.then(
      () => refreshList(),
      (failure: unknown) => setError(message(failure)),
    );
  const actions: ThreadActions = {
    open: (id) => open({ kind: "thread", id }),
    rename: (id, title) => {
      void act(api.renameThread(id, title)).then(() => {
        if (reload.current?.id === id) reload.current.load();
      });
    },
    pin: (id, pinned) => void act(api.pinThread(id, pinned)),
    archive: (id) => {
      const selected = navigation.current;
      api.archiveThread(id).then(() => {
        refreshList();
        if (openId === id && selected === navigation.current) openRef.current({ kind: "new" });
      }, failure => setError(message(failure)));
    },
    stop: (id) => void act(api.stopThread(id)),
    rerun: id => void launch(id, () => api.rerunThread(id)),
    openFolder: (id) => void act(api.openThreadFolder(id)),
  };

  return { page, view, open, openId, pendingId, reload, actions, start, starting, invalidate };
}
