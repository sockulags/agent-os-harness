import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { IconLayoutSidebar } from "@tabler/icons-react";
import type { Api } from "./api";
import grain from "./assets/grain.svg";
import { SettingsDialog, type SettingsSection } from "./components/settings-dialog";
import { PreferencesPage } from "./pages/PreferencesPage";
import { MissionControl, type MissionView } from "./components/mission-control";
import { Sidebar, type ThreadActions } from "./components/sidebar";
import { WindowControls } from "./components/window-controls";
import type { CapabilityMatrix } from "./contracts/CapabilityMatrix";
import type { MainAgentChoice } from "./contracts/MainAgentChoice";
import type { AgentOsSource } from "./contracts/AgentOsSource";
import type { Resources } from "./contracts/Resources";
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

/** Spec 62, "soft light": a faint teal glow from the top-left corner and a light grain, no lines. */
function SoftLight() {
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      {/* Lucas: the glass looked flat on a calm wallpaper, so the window carries its own light:
          teal from the top left, a warm glow on the right, a cool one at the bottom. */}
      <div className="absolute inset-0 bg-[radial-gradient(60rem_40rem_at_0%_0%,rgb(13_148_136/0.16),transparent_70%),radial-gradient(40rem_36rem_at_100%_45%,rgb(245_158_11/0.045),transparent_70%),radial-gradient(50rem_30rem_at_45%_110%,rgb(99_102_241/0.05),transparent_70%)] dark:bg-[radial-gradient(60rem_40rem_at_0%_0%,rgb(45_212_191/0.14),transparent_70%),radial-gradient(40rem_36rem_at_100%_45%,rgb(245_158_11/0.035),transparent_70%),radial-gradient(50rem_30rem_at_45%_110%,rgb(99_102_241/0.05),transparent_70%)]" />
      <div className="absolute inset-0 opacity-[0.05] dark:opacity-[0.03]" style={{ backgroundImage: `url(${grain})` }} />
    </div>
  );
}

export function App({ api, initial = { kind: "new" } }: { api: Api; initial?: Page }) {
  const [versions, setVersions] = useState<ProviderVersion[]>([]);
  const syncStarted = useRef(false);
  const [version, setVersion] = useState<string | null>(null);
  const [matrix, setMatrix] = useState<Loaded>({ state: "loading" });
  const [mission, setMission] = useState<MissionView | null>(null);
  const [threads, setThreads] = useState<ThreadRow[]>([]);
  const [shell, setShell] = useState<WindowShell>({ glass: false, customFrame: false });
  const [choices, setChoices] = useState<MainAgentChoice[]>([]);
  const [defaultTrust, setDefaultTrust] = useState<Trust>("standard");
  const [compact, setCompact] = useState(() => window.innerWidth < 820);
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const sidebarVisible = compact ? drawer : !collapsed;
  useEffect(() => {
    const resize = () => {
      setCompact(window.innerWidth < 820);
      setDrawer(false);
    };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const toggleSidebar = () => compact ? setDrawer(value => !value) : setCollapsed(value => !value);
  const [page, setPage] = useState<Main>(isSection(initial) ? { kind: "new" } : initial);
  const [dialog, setDialog] = useState<SettingsSection | null>(isSection(initial) ? initial.kind : null);
  const [view, setView] = useState<ThreadView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [probe, setProbe] = useState<ProbeRun>({ running: false, provider: null, lines: [], error: null });
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [source, setSource] = useState<AgentOsSource | null>(null);
  const [fetching, setFetching] = useState(false);
  const [resources, setResources] = useState<Resources | null>(null);
  const [updateCheck, setUpdateCheck] = useState<"idle" | "checking" | "current">("idle");
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [update, setUpdate] = useState<string | null>(null);
  const [playbooks, setPlaybooks] = useState<PlaybookCommand[]>([]);
  const media = useMemo(
    () => ({
      src: (path: string) => api.mediaSrc(path),
      previewHtml: (thread: string, path: string) => api.previewHtml(thread, path),
      open: (path: string) => void api.openMedia(path).catch((failure: unknown) => setError(message(failure))),
      reveal: (path: string) => void api.revealMedia(path).catch((failure: unknown) => setError(message(failure))),
    }),
    [api],
  );

  const listRequest = useRef(0);
  const refreshList = useCallback(() => {
    const request = ++listRequest.current;
    api.listThreads().then((rows) => {
      if (request === listRequest.current) setThreads(rows);
    }, (failure: unknown) => setError(message(failure)));
  }, [api]);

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
  const answerCard = useCallback((card: string, answer: string) => {
    if (page.kind !== "thread") return;
    setError(null);
    api.answerCard(page.id, card, answer).catch((failure: unknown) => setError(message(failure)));
  }, [api, page]);

  const openId = pendingId ?? (page.kind === "thread" ? page.id : null);
  useEffect(() => {
    if (!openId) return;
    let current = true;
    let latest = 0;
    const load = () => {
      const request = ++latest;
      return api.threadView(openId).then(
        (loaded) => {
          if (!current || request !== latest) return;
          setView(loaded);
          setPage((shown) => shown.kind === "thread" && shown.id === openId ? shown : { kind: "thread", id: openId });
          setPendingId(null);
        },
        (failure: unknown) => {
          if (!current || request !== latest) return;
          setPendingId(null);
          setError(message(failure));
        },
      );
    };
    void load();
    const stop = api.onThreadChanged((id) => {
      if (id === openId) void load();
    });
    // Spec 69: the words a turn is writing arrive between two ledger changes.
    const stopLive = api.onThreadLive(({ id, live }) => {
      if (id === openId && current) setView((known) => (known && known.meta.id === id ? { ...known, live } : known));
    });
    return () => {
      current = false;
      stop();
      stopLive();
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

  // Spec 56: samples only while the resources page is open.
  const onResources = dialog === "resources";
  const sampleResources = useCallback(
    () =>
      api.resources().then(
        (loaded) => {
          setResources(loaded);
          return loaded.sampleSeconds;
        },
        (failure: unknown) => {
          setError(message(failure));
          return null;
        },
      ),
    [api],
  );
  useEffect(() => {
    if (!onResources) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current = true;
    const next = () =>
      void sampleResources().then((seconds) => {
        if (current && seconds) timer = setTimeout(next, seconds * 1000);
      });
    next();
    return () => {
      current = false;
      if (timer) clearTimeout(timer);
    };
  }, [onResources, sampleResources]);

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
        if (openId === id) void api.threadView(id).then((loaded) => setView((known) => known?.meta.id === loaded.meta.id ? loaded : known));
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
        inert={pendingId !== null}
        aria-busy={pendingId !== null}
      >
        {page.kind === "new" && (
          <NewThreadPage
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
              setError(null);
              const start = attachments.length
                ? api.startThread(provider, project, text, choice, attachments)
                : api.startThread(provider, project, text, choice);
              start.then(
                (id) => {
                  refreshList();
                  open({ kind: "thread", id });
                },
                (failure: unknown) => setError(message(failure)),
              );
            }}
          />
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
                () => api.threadView(page.id).then((loaded) => setView((known) => known?.meta.id === loaded.meta.id ? loaded : known)),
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
            onAttach={(file) => api.saveAttachment(file)}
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
            onDismiss={(card) => {
              setError(null);
              api.dismissCard(page.id, card).catch((failure: unknown) => setError(message(failure)));
            }}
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
            onUndoSetting={(change) => {
              setError(null);
              api.undoSetting(page.id, change).catch((failure: unknown) => setError(message(failure)));
            }}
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
