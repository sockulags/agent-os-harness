import { useCallback, useEffect, useState } from "react";

import type { Api } from "./api";
import styles from "./App.module.css";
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
    <div className={styles.shell}>
      <nav className={styles.sidebar} aria-label="Threads">
        <div className={styles.brand}>
          <h1 className={styles.name}>Harness</h1>
          <span className={styles.version} data-testid="version">
            {version ? `v${version}` : ""}
          </span>
        </div>
        <button type="button" className={styles.navButton} aria-current={page.kind === "new"} onClick={() => open({ kind: "new" })}>
          New thread
        </button>
        <ul className={styles.threadList}>
          {threads.map((thread) => (
            <li key={thread.id}>
              <button
                type="button"
                className={styles.threadButton}
                aria-current={openId === thread.id}
                onClick={() => open({ kind: "thread", id: thread.id })}
              >
                <span className={styles.threadTitle}>{thread.title}</span>
                <span className={styles.threadMeta}>{thread.provider}</span>
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className={styles.navButton}
          aria-current={page.kind === "providers"}
          onClick={() => open({ kind: "providers" })}
        >
          Providers
        </button>
        <button
          type="button"
          className={styles.navButton}
          aria-current={page.kind === "settings"}
          onClick={() => open({ kind: "settings" })}
        >
          Settings
        </button>
        <button
          type="button"
          className={styles.navButton}
          aria-current={page.kind === "resources"}
          onClick={() => open({ kind: "resources" })}
        >
          Resources
        </button>
      </nav>
      <main className={styles.main}>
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
