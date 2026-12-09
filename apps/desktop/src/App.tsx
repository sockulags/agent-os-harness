import { IconCpu, IconPlugConnected, IconPlus, IconSettings } from "@tabler/icons-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";

import type { Api } from "./api";
import { Separator } from "./components/ui/separator";
import type { CapabilityMatrix } from "./contracts/CapabilityMatrix";
import type { MainAgentChoice } from "./contracts/MainAgentChoice";
import type { AgentOsSource } from "./contracts/AgentOsSource";
import type { Resources } from "./contracts/Resources";
import type { SettingsPage as SettingsData } from "./contracts/SettingsPage";
import type { ThreadMeta } from "./contracts/ThreadMeta";
import type { ThreadView } from "./contracts/ThreadView";
import type { Trust } from "./contracts/Trust";
import { MatrixPage } from "./pages/MatrixPage";
import { NewThreadPage } from "./pages/NewThreadPage";
import { ResourcesPage } from "./pages/ResourcesPage";
import { SettingsPage } from "./pages/SettingsPage";
import { ThreadPage } from "./pages/ThreadPage";

type Loaded = { state: "loading" } | { state: "ready"; matrix: CapabilityMatrix | null } | { state: "error"; message: string };
type ProbeRun = { running: boolean; lines: string[]; error: string | null };
type Page = { kind: "new" } | { kind: "providers" } | { kind: "settings" } | { kind: "resources" } | { kind: "thread"; id: string };

const navItem =
  "flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left text-sm transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground aria-[current=true]:bg-sidebar-accent aria-[current=true]:font-medium aria-[current=true]:text-sidebar-accent-foreground [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";

/** The last part of a Windows or POSIX path. */
function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

/** Threads by project, in the order each project was last used; threads without one come last. */
function projects(threads: ThreadMeta[]): { project: string | null; threads: ThreadMeta[] }[] {
  const groups: { project: string | null; threads: ThreadMeta[] }[] = [];
  for (const thread of threads) {
    const known = groups.find((group) => group.project === thread.project);
    if (known) known.threads.push(thread);
    else groups.push({ project: thread.project, threads: [thread] });
  }
  return [...groups.filter((group) => group.project !== null), ...groups.filter((group) => group.project === null)];
}

function NavButton({ current, icon, onClick, children }: { current: boolean; icon: ReactNode; onClick(): void; children: ReactNode }) {
  return (
    <button type="button" className={navItem} aria-current={current} onClick={onClick}>
      {icon}
      {children}
    </button>
  );
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function App({ api, initial = { kind: "new" } }: { api: Api; initial?: Page }) {
  const [version, setVersion] = useState<string | null>(null);
  const [matrix, setMatrix] = useState<Loaded>({ state: "loading" });
  const [threads, setThreads] = useState<ThreadMeta[]>([]);
  const [choices, setChoices] = useState<MainAgentChoice[]>([]);
  const [defaultTrust, setDefaultTrust] = useState<Trust>("standard");
  const [page, setPage] = useState<Page>(initial);
  const [view, setView] = useState<ThreadView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [probe, setProbe] = useState<ProbeRun>({ running: false, lines: [], error: null });
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [source, setSource] = useState<AgentOsSource | null>(null);
  const [fetching, setFetching] = useState(false);
  const [resources, setResources] = useState<Resources | null>(null);

  const refreshList = useCallback(() => {
    api.listThreads().then(setThreads, (failure: unknown) => setError(message(failure)));
  }, [api]);

  useEffect(() => {
    api.appVersion().then(setVersion, () => setVersion(null));
    api.probeMatrix().then(
      (loaded) => setMatrix({ state: "ready", matrix: loaded }),
      (failure: unknown) => setMatrix({ state: "error", message: String(failure) }),
    );
    api.mainAgents().then(setChoices, () => setChoices([]));
    api.defaultTrust().then(setDefaultTrust, () => setDefaultTrust("standard"));
    refreshList();
  }, [api, refreshList]);

  const openId = page.kind === "thread" ? page.id : null;
  useEffect(() => {
    if (!openId) return;
    let current = true;
    const load = () =>
      api.threadView(openId).then(
        (loaded) => current && setView(loaded),
        (failure: unknown) => current && setError(message(failure)),
      );
    void load();
    const stop = api.onThreadChanged((id) => {
      if (id === openId) void load();
    });
    return () => {
      current = false;
      stop();
    };
  }, [api, openId]);

  const recentFolders = [...new Set(threads.flatMap((thread) => (thread.project ? [thread.project] : [])))];

  const onSettings = page.kind === "settings";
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
  const onResources = page.kind === "resources";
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

  const runProbe = () => {
    setProbe({ running: true, lines: [], error: null });
    const stop = api.onProbeProgress((line) => setProbe((run) => ({ ...run, lines: [...run.lines, line] })));
    api.runProbe().then(
      (loaded) => {
        stop();
        setMatrix({ state: "ready", matrix: loaded });
        setProbe({ running: false, lines: [], error: null });
        api.mainAgents().then(setChoices, () => setChoices([]));
      },
      (failure: unknown) => {
        stop();
        setProbe((run) => ({ ...run, running: false, error: message(failure) }));
      },
    );
  };

  const open = (next: Page) => {
    setError(null);
    setView(null);
    setPage(next);
  };

  return (
    <div className="grid h-screen grid-cols-[16rem_1fr] bg-background text-foreground">
      <nav className="flex min-h-0 flex-col gap-1 border-r bg-sidebar p-3 text-sidebar-foreground" aria-label="Threads">
        <div className="flex items-baseline gap-2 px-2 pt-1 pb-3">
          <h1 className="font-heading text-base font-semibold tracking-tight">Harness</h1>
          <span className="text-xs text-muted-foreground" data-testid="version">
            {version ? `v${version}` : ""}
          </span>
        </div>
        <NavButton current={page.kind === "new"} icon={<IconPlus />} onClick={() => open({ kind: "new" })}>
          New thread
        </NavButton>
        {/* Threads sit under their project, so no thread has to say where it works. */}
        <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-1 pt-3">
          {projects(threads).map(({ project, threads: inProject }) => (
            <div key={project ?? ""} role="group" aria-label={project ? folderName(project) : "No project"}>
              <p className="truncate px-2 pb-1 text-xs font-medium text-muted-foreground" title={project ?? undefined}>
                {project ? folderName(project) : "No project"}
              </p>
              <ul className="flex flex-col gap-0.5">
                {inProject.map((thread) => (
                  <li key={thread.id}>
                    <button
                      type="button"
                      className={navItem}
                      aria-current={openId === thread.id}
                      title={thread.provider}
                      onClick={() => open({ kind: "thread", id: thread.id })}
                    >
                      <span className="w-full truncate text-left">{thread.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <Separator className="my-2" />
        <NavButton current={page.kind === "providers"} icon={<IconPlugConnected />} onClick={() => open({ kind: "providers" })}>
          Providers
        </NavButton>
        <NavButton current={page.kind === "settings"} icon={<IconSettings />} onClick={() => open({ kind: "settings" })}>
          Settings
        </NavButton>
        <NavButton current={page.kind === "resources"} icon={<IconCpu />} onClick={() => open({ kind: "resources" })}>
          Resources
        </NavButton>
      </nav>
      <main className="flex min-h-0 flex-col overflow-y-auto">
        {page.kind === "providers" && <MatrixPage loaded={matrix} probe={probe} onRunProbe={runProbe} />}
        {page.kind === "resources" && (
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
        {page.kind === "settings" && (
          <SettingsPage
            page={settings}
            error={error}
            source={source}
            fetching={fetching}
            onFetch={fetchAgentOs}
            onChange={(key, value, reason) => {
              setError(null);
              return api.changeSetting(key, value, reason).then(
                () => loadSettings(),
                (failure: unknown) => {
                  setError(message(failure));
                  throw failure;
                },
              );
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
        {page.kind === "new" && (
          <NewThreadPage
            choices={choices}
            recentFolders={recentFolders}
            listFolders={api.listFolders}
            defaultTrust={defaultTrust}
            error={error}
            onOpenProviders={() => open({ kind: "providers" })}
            onStart={(provider, project, text, choice) => {
              setError(null);
              api.startThread(provider, project, text, choice).then(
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
          <ThreadPage
            view={view}
            error={error}
            choice={choices.find((known) => known.provider === view.meta.provider) ?? null}
            onChoice={(picked) => {
              setError(null);
              api.changeChoice(page.id, picked).then(
                () => api.threadView(page.id).then(setView),
                (failure: unknown) => setError(message(failure)),
              );
            }}
            onSend={(text) => {
              setError(null);
              api.sendMessage(page.id, text).catch((failure: unknown) => setError(message(failure)));
            }}
            onStop={() => void api.stopTurn()}
            onAnswer={(card, answer) => void api.answerCard(card, answer)}
            onStopWorker={(worker) => {
              setError(null);
              api.stopWorker(page.id, worker).catch((failure: unknown) => setError(message(failure)));
            }}
            onUndoSetting={(change) => {
              setError(null);
              api.undoSetting(page.id, change).catch((failure: unknown) => setError(message(failure)));
            }}
          />
        )}
      </main>
    </div>
  );
}
