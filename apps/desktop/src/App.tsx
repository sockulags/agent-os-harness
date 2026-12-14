import { refreshQueue, reuseHistory } from "./threadRefresh";
import { ProjectGit } from "./pages/ProjectGit";
import { clearNew } from "./pages/composeState";
import { useWorkspace } from "./pages/useWorkspace";
import { useThreadMedia } from "./useThreadMedia";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { IconLayoutSidebar } from "@tabler/icons-react";
import type { Api } from "./api";
import { SoftLight } from "./SoftLight";
import { read, write } from "./pages/localDraft";
import { SettingsDialog, type SettingsSection } from "./components/settings-dialog";
import { PreferencesPage } from "./pages/PreferencesPage";
import { MissionControl } from "./components/mission-control";
import { Sidebar, type ThreadActions } from "./components/sidebar";
import { WindowControls } from "./components/window-controls";
import type { CapabilityMatrix } from "./contracts/CapabilityMatrix";
import type { MainAgentChoice } from "./contracts/MainAgentChoice";
import type { AgentOsSource } from "./contracts/AgentOsSource";
import { useResources } from "./useResources";
import type { SettingsPage as SettingsData } from "./contracts/SettingsPage";
import type { ThreadRow } from "./contracts/ThreadRow";
import type { PlaybookCommand } from "./contracts/PlaybookCommand";
import type { ThreadView } from "./contracts/ThreadView";
import type { Trust } from "./contracts/Trust";
import type { WindowShell } from "./contracts/WindowShell";
import { cn } from "./lib/utils";
import type { ProviderVersion } from "./contracts/ProviderVersion";
import type { VersionAction } from "./contracts/VersionAction";
import { MatrixPage, type ProbeRun } from "./pages/MatrixPage";
import { NewThreadPage } from "./pages/NewThreadPage";
import { LaunchSurface, type Launch, type LaunchHandle } from "./pages/LaunchSurface";
import { ResourcesPage } from "./pages/ResourcesPage";
import { SettingsPage } from "./pages/SettingsPage";
import { RenderContext } from "./components/render-frame";
import { ThreadPage } from "./pages/ThreadPage";

type Loaded = { state: "loading" } | { state: "ready"; matrix: CapabilityMatrix | null } | { state: "error"; message: string };
type Main = { kind: "new" } | { kind: "thread"; id: string };
/** What opens first: the start page, a thread, or a section of the settings dialog over the start page. */
type Page = Main | { kind: SettingsSection };
const isSection = (page: Page): page is { kind: SettingsSection } => page.kind !== "new" && page.kind !== "thread";

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function App({ api, initial = { kind: "new" }, restore = false }: { api: Api; initial?: Page; restore?: boolean }) {
  const [versions, setVersions] = useState<ProviderVersion[]>([]);
  const syncStarted = useRef(false);
  const [version, setVersion] = useState<string | null>(null);
  const [matrix, setMatrix] = useState<Loaded>({ state: "loading" });
  const { mission, setMission, dialog, setDialog, compact, drawer, setDrawer, sidebarVisible, toggleSidebar } =
    useWorkspace(restore, isSection(initial) ? initial.kind : null);
  const [threads, setThreads] = useState<ThreadRow[]>([]);
  const [shell, setShell] = useState<WindowShell>({ glass: false, customFrame: false });
  const [choices, setChoices] = useState<MainAgentChoice[]>([]);
  const [defaultTrust, setDefaultTrust] = useState<Trust>("standard");
  const [page, setPage] = useState<Main>(isSection(initial) ? { kind: "new" } : initial);
  const [view, setView] = useState<ThreadView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [probe, setProbe] = useState<ProbeRun>({ running: false, provider: null, lines: [], error: null });
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [source, setSource] = useState<AgentOsSource | null>(null);
  const [fetching, setFetching] = useState(false);
  const { resources, sampleResources } = useResources(api, dialog === "resources", setError);
  const [updateCheck, setUpdateCheck] = useState<"idle" | "checking" | "current">("idle");
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [update, setUpdate] = useState<string | null>(null);
  const [playbooks, setPlaybooks] = useState<PlaybookCommand[]>([]);
  const media = useThreadMedia(api, setError);
  const refreshList = useMemo(() => refreshQueue(
    () => api.listThreads(), setThreads, failure => setError(message(failure)),
  ), [api]);
  useEffect(() => refreshList.cancel, [refreshList]);

  useEffect(() => {
    api.appVersion().then(setVersion, () => setVersion(null));
    api.windowShell().then(setShell, () => undefined);
    api.probeMatrix().then(
      (loaded) => setMatrix({ state: "ready", matrix: loaded }),
      (failure: unknown) => setMatrix({ state: "error", message: String(failure) }),
    );
    api.mainAgents().then(setChoices, () => setChoices([]));
    api.defaultTrust().then(setDefaultTrust, () => setDefaultTrust("standard"));
    api.updateReady().then((ready) => { if (ready) setUpdate(ready); }, () => {});
    api.playbookCommands().then(setPlaybooks, () => setPlaybooks([]));
    refreshList();
  }, [api, refreshList]);

  // Spec 70: a downloaded update says so at the sidebar's foot.
  useEffect(() => api.onUpdateReady(setUpdate), [api]);

  // Any thread's ledger can move it to another section, so the list follows every change.
  useEffect(() => api.onThreadChanged(() => refreshList()), [api, refreshList]);

  // The see-through window needs the page behind the app to be see-through too.
  useEffect(() => {
    document.documentElement.classList.toggle("glass", shell.glass);
  }, [shell.glass]);

  // Keep the displayed page and its actions together until the next thread is ready.
  const [pendingId, setPendingId] = useState<string | null>(null);
  const surface = useRef<LaunchHandle>(null);
  const launch = useRef<(Launch & { id?: string }) | null>(null);
  const [focusThread, setFocusThread] = useState<string | null>(null);
  const dismissCard = useCallback((card: string) => {
    if (page.kind !== "thread") return;
    setError(null);
    api.dismissCard(page.id, card).catch((failure: unknown) => setError(message(failure)));
  }, [api, page]);
  const undoSetting = useCallback((change: number) => {
    if (page.kind !== "thread") return;
    setError(null);
    api.undoSetting(page.id, change).catch((failure: unknown) => setError(message(failure)));
  }, [api, page]);
  const answerCard = useCallback((card: string, answer: string) => {
    if (page.kind !== "thread") return;
    setError(null);
    api.answerCard(page.id, card, answer).catch((failure: unknown) => setError(message(failure)));
  }, [api, page]);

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

  const recentFolders = [...new Set(threads.flatMap((row) => (row.meta.project ? [row.meta.project] : [])))];

  const onSettings = dialog === "settings";
  const loadSettings = useCallback(() => {
    api.agentOsSource().then(setSource, (failure: unknown) => setError(message(failure)));
    return api.settingsPage().then(
      (loaded) => setSettings(loaded),
      (failure: unknown) => setError(message(failure)),
    );
  }, [api]);
  const fetchAgentOs = () => {
    setError(null);
    setFetching(true);
    api.fetchAgentOs().then(
      (loaded) => {
        setFetching(false);
        setSource(loaded);
      },
      (failure: unknown) => {
        setFetching(false);
        setError(message(failure));
      },
    );
  };
  useEffect(() => {
    if (onSettings) void loadSettings();
  }, [onSettings, loadSettings]);

  const refreshVersions = useCallback(() => {
    api.providerVersions?.().then(setVersions, (failure: unknown) =>
      setProbe((run) => ({ ...run, error: message(failure) })));
  }, [api]);

  const syncVersions = useCallback((provider: string | null, action: VersionAction) => {
    if (!api.syncProviders) return;
    setProbe({ running: true, provider: null, lines: ["Checking adapter versions…"], error: null });
    const stop = api.onProbeProgress((line) => setProbe((run) => ({ ...run, lines: [line] })));
    api.syncProviders(provider, action).then((loaded) => {
      setMatrix({ state: "ready", matrix: loaded });
      setProbe({ running: false, provider: null, lines: [], error: null });
      api.mainAgents().then(setChoices, () => setChoices([]));
    }, (failure: unknown) => setProbe((run) => ({ ...run, running: false, error: message(failure) })))
      .finally(() => { stop(); refreshVersions(); });
  }, [api, refreshVersions]);

  useEffect(() => {
    refreshVersions();
    const stop = api.onVersionsChanged?.(() => {
      refreshVersions();
      api.mainAgents().then(setChoices, () => setChoices([]));
      api.probeMatrix().then((matrix) => setMatrix({ state: "ready", matrix }), () => undefined);
    });
    if (!syncStarted.current) {
      syncStarted.current = true;
      syncVersions(null, "background");
    }
    return stop;
  }, [api, refreshVersions, syncVersions]);

  const runProbe = (provider: string | null) => {
    setProbe({ running: true, provider, lines: [], error: null });
    const stop = api.onProbeProgress((line) => setProbe((run) => ({ ...run, lines: [...run.lines, line] })));
    api.runProbe(provider).then(
      (loaded) => {
        stop();
        refreshVersions();
        setMatrix({ state: "ready", matrix: loaded });
        setProbe({ running: false, provider: null, lines: [], error: null });
        api.mainAgents().then(setChoices, () => setChoices([]));
      },
      (failure: unknown) => {
        stop();
        setProbe((run) => ({ ...run, running: false, error: message(failure) }));
      },
    );
  };

  const open = (next: Page) => {
    setMission(null);
    setDrawer(false);
    setError(null);
    if (isSection(next)) {
      setDialog(next.kind);
      return;
    }
    setDialog(null);
    setFocusThread(null);
    if (launch.current) {
      launch.current = null;
      surface.current?.clear();
    }
    if (next.kind === "thread" && page.kind === "thread" && view) {
      setPendingId(next.id === page.id ? null : next.id);
      return;
    }
    setPendingId(null);
    if (next.kind !== "thread") setView(null);
    setPage(next);
  };  // Spec 70: a click on a notification opens its thread.
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => api.onOpenThread((id) => openRef.current({ kind: "thread", id })), [api]);


  // Ctrl+N starts a new thread from anywhere; Ctrl+, opens the settings dialog.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() === "b" && !document.querySelector('[role="dialog"],dialog:modal')) {
        event.preventDefault();
        toggleSidebar();
      } else if (event.key.toLowerCase() === "n") {
        event.preventDefault();
        open({ kind: "new" });
      } else if (event.key === ",") {
        event.preventDefault();
        open({ kind: "settings" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [compact]);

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
      void act(api.archiveThread(id)).then(() => {
        if (openId === id) open({ kind: "new" });
      });
    },
    stop: (id) => void act(api.stopThread(id)),
    rerun: (id) => {
      setError(null);
      api.rerunThread(id).then(
        (started) => {
          refreshList();
          open({ kind: "thread", id: started });
        },
        (failure: unknown) => setError(message(failure)),
      );
    },
    openFolder: (id) => void act(api.openThreadFolder(id)),
  };

  return (
    <div
      className={cn(
        "relative h-screen overflow-hidden text-foreground",
        // Glass: a tint over the blurred desktop. Without it, the same tone, solid.
        shell.glass ? "bg-stone-50/78 dark:bg-stone-950/80" : "bg-stone-50 dark:bg-stone-950",
      )}
      data-glass={shell.glass}
      onClickCapture={(event) => {
        if (!api.openWebLink || !(event.target instanceof Element)) return;
        const link = event.target.closest<HTMLAnchorElement>('a[target="_blank"][href]');
        if (!link || !/^https?:\/\//i.test(link.getAttribute("href") ?? "")) return;
        event.preventDefault();
        void api.openWebLink(link.href).catch((failure: unknown) => setError(message(failure)));
      }}
    >
      <SoftLight />
      <div className="relative flex h-full" onKeyDown={(e) => {
        if (e.key === "Escape" && compact && drawer) {
          e.preventDefault();
          setDrawer(false);
        }
      }}>
        {compact && drawer && <button aria-label="Dismiss navigation" tabIndex={-1} className="absolute inset-0 z-30 bg-black/35" onClick={toggleSidebar} />}
        <div id="thread-sidebar" className={cn("min-h-0 w-64 shrink-0 flex-col border-r border-black/[0.06] dark:border-white/[0.06]", sidebarVisible ? "flex" : "hidden", compact ? "absolute inset-y-0 left-0 z-40 bg-background shadow-xl" : "bg-teal-950/[0.025] dark:bg-white/[0.025]")}>
          <Sidebar
            git={<ProjectGit api={api} rows={threads} restore={restore} onPrepare={actions.open} />}
            rows={threads}
            current={openId}
            page={page.kind === "new" ? "new" : null}
            settingsOpen={dialog !== null}
            version={version}
            onOverview={(view) => { setDrawer(false); setMission(view); refreshList(); }}
            onNew={() => open({ kind: "new" })}
            onSettings={() => open({ kind: "settings" })}
            actions={actions}
            update={update}
            onRestart={() => void api.restartToUpdate().catch((failure: unknown) => setError(message(failure)))}
          />
        </div>
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col" inert={compact && drawer}>
          <button type="button" className="absolute left-2 top-2 z-20 grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/5 hover:text-foreground" aria-label={sidebarVisible ? "Hide threads" : "Show threads"} aria-expanded={sidebarVisible} aria-controls="thread-sidebar" title="Toggle threads (Ctrl+B)" onClick={toggleSidebar}>
            <IconLayoutSidebar className="size-4.5" />
          </button>
          {shell.customFrame && <WindowControls className="absolute top-0 right-0 z-20" />}
          {/* Pages without a header of their own still get a strip to drag the window by. */}
          {page.kind !== "thread" && <div className="h-12 shrink-0" data-tauri-drag-region />}
      {/* The transcript and work panel scroll independently. An outer scrollbar shifts both. */}
      <main
        className={cn("flex min-h-0 flex-1 flex-col", page.kind === "thread" ? "overflow-hidden" : "overflow-y-auto")}
        inert={pendingId !== null && page.kind !== "new"}
        aria-busy={pendingId !== null}
      >
        {page.kind === "new" && (
          <LaunchSurface ref={surface}
            send={(id, text, alternate) => api.sendMessage(id, text, [], alternate)}
            failed={failure => setError(message(failure))}>
            <NewThreadPage
              restore={restore}
              mediaSrc={api.mediaSrc}
              choices={choices}
              projectChoices={api.mainAgents}
              recentFolders={recentFolders}
              chooseProject={api.chooseProject}
              listFolders={api.listFolders}
              defaultTrust={defaultTrust}
              error={error}
              onOpenProviders={() => open({ kind: "providers" })}
              saveAttachment={api.saveAttachment}
              onStart={(provider, project, text, choice, attachments) => {
                if (launch.current || !surface.current) return;
                const request: Launch & { id?: string } = surface.current.begin(text, attachments);
                launch.current = request;
                if (error) setError(null);
                const original = read("harness.new.draft");
                const start = attachments.length
                  ? api.startThread(provider, project, text, choice, attachments)
                  : api.startThread(provider, project, text, choice);
                start.then(
                  (id) => {
                    if (restore) clearNew(original);
                    request.id = id;
                    request.attach(id);
                    refreshList();
                    if (launch.current === request) setPendingId(id);
                  },
                  (failure: unknown) => {
                    if (launch.current !== request) return;
                    launch.current = null;
                    surface.current?.clear(true);
                    setError(message(failure));
                  },
                );
              }}
            />
          </LaunchSurface>
        )}
        {page.kind === "thread" && view && (
          <RenderContext.Provider value={{
            thread: view.meta.id,
            maxHeight: view.renderMaxHeight,
            src: api.renderSrc,
            source: api.renderSource,
            log: (id, lines) => void api.renderLog(view.meta.id, id, lines).catch((failure: unknown) => setError(message(failure))),
          }}>
          <ThreadPage
            focusComposer={focusThread === page.id}
            onReview={api.threadReview}
            onArtifact={api.reviewArtifact}
            onStartReview={api.startReview && (() => {
              setError(null);
              return api.startReview!(page.id).catch((failure: unknown) => setError(message(failure)));
            })}
            onPause={api.pauseThread}
            onResume={api.resumeThread}
            onUndoBuilder={api.undoBuilder}
            projectApi={api}
            key={page.id}
            view={view}
            headerInset={shell.customFrame}
            error={error}
            choice={choices.find((known) => known.provider === view.meta.provider) ?? null}
            onChoice={(picked) => {
              setError(null);
              api.changeChoice(page.id, picked).then(
                () => { if (reload.current?.id === page.id) reload.current.load(); },
                (failure: unknown) => setError(message(failure)),
              );
            }}
            onSend={(text, attachments, other) => {
              setError(null);
              const sent = other ? api.sendMessage(page.id, text, attachments, true) : api.sendMessage(page.id, text, attachments);
              return sent.then(() => true, (failure: unknown) => {
                setError(message(failure));
                return false;
              });
            }}
            onAttach={api.saveAttachment}
            media={media}
            onStop={() => api.stopTurn(page.id)}
            onSteer={() => void api.steerTurn(page.id).catch((failure: unknown) => setError(message(failure)))}
            onUnqueue={(index) => api.unqueueMessage(page.id, index)}
            onAnswer={answerCard}
            agents={choices}
            playbooks={playbooks}
            onRerun={() => actions.rerun(page.id)}
            onSwitchAgent={(provider, model) => {
              setError(null);
              (model ? api.switchMainAgent(page.id, provider, model) : api.switchMainAgent(page.id, provider)).catch((failure: unknown) =>
                setError(message(failure)),
              );
            }}
            onDismiss={dismissCard}
            onStopWorker={(worker) => {
              setError(null);
              api.stopWorker(page.id, worker).catch((failure: unknown) => setError(message(failure)));
            }}
            onMessageWorker={(worker, text) => {
              setError(null);
              api.messageWorker(page.id, worker, text).catch((failure: unknown) => setError(message(failure)));
            }}
            onRestartWorker={(worker, model) => {
              setError(null);
              api.restartWorker(page.id, worker, model).catch((failure: unknown) => setError(message(failure)));
            }}
            onCompact={() => {
              setError(null);
              api.compactThread(page.id).catch((failure: unknown) => setError(message(failure)));
            }}
            onUndoSetting={undoSetting}
          />
          </RenderContext.Provider>
        )}
      </main>
        </div>
      </div>
      {mission && (
        <MissionControl
          view={mission}
          onView={setMission}
          scan={api.conflicts}
          rows={threads}
          onAnswer={async (thread, card, answer) => {
            await api.answerCard(thread, card, answer);
            refreshList();
          }}
          onClose={() => setMission(null)}
          onOpen={(id) => open({ kind: "thread", id })}
        />
      )}
      <SettingsDialog section={dialog} onSection={(section) => open({ kind: section })} onClose={() => setDialog(null)}>
          {dialog === "providers" && (
            <MatrixPage
              loaded={matrix}
              probe={probe}
              versions={versions}
              onVersion={syncVersions}
              onRunProbe={runProbe}
              choices={choices}
              onPicker={(key, value) => {
                setError(null);
                api.changeSetting(key, value, "Picked on the Providers page").then(
                  () => api.mainAgents().then(setChoices),
                  (failure: unknown) => setError(message(failure)),
                );
              }}
            />
          )}
          {dialog === "preferences" && <PreferencesPage load={api.preferences} save={api.savePreferences} />}
          {dialog === "resources" && (
            <ResourcesPage
              resources={resources}
              error={error}
              onStop={(row) => {
                if (!row.thread) return;
                setError(null);
                api.stopProcess(row.thread, row.worker).then(
                  () => void sampleResources(),
                  (failure: unknown) => setError(message(failure)),
                );
              }}
            />
          )}
          {dialog === "settings" && (
            <SettingsPage
              page={settings}
              version={version}
              update={update}
              updateCheck={updateCheck}
              updateError={updateError}
              onCheck={() => {
                setUpdateError(null);
                setUpdateCheck("checking");
                api.checkForUpdates().then((ready) => {
                  if (ready) setUpdate(ready);
                  setUpdateCheck(ready ? "idle" : "current");
                }, (failure: unknown) => {
                  setUpdateCheck("idle");
                  setUpdateError(message(failure));
                });
              }}
              onRestart={() => void api.restartToUpdate().catch((failure: unknown) => setUpdateError(message(failure)))}
              error={error}
              source={source}
              fetching={fetching}
              onFetch={fetchAgentOs}
              onChange={(key, value, reason) => {
                setError(null);
                // The row that made the change shows why it was refused.
                return api.changeSetting(key, value, reason).then(() => loadSettings());
              }}
              onUndo={(change) => {
                setError(null);
                api.undoSettingChange(change).then(
                  () => loadSettings(),
                  (failure: unknown) => setError(message(failure)),
                );
              }}
            />
          )}
      </SettingsDialog>
    </div>
  );
}
