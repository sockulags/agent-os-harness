import { useCallback, useEffect, useRef, useState } from "react";

import type { Api } from "./api";
import type { MainAgentChoice } from "./contracts/MainAgentChoice";
import type { ProviderVersion } from "./contracts/ProviderVersion";
import type { VersionAction } from "./contracts/VersionAction";
import { message } from "./lib/utils";
import type { Loaded, ProbeRun } from "./pages/MatrixPage";

const IDLE: ProbeRun = { running: false, provider: null, lines: [], error: null };

/** The providers' last test, versions and picker choices, kept in step while a test or update runs. */
export function useProviders(api: Api) {
  const [matrix, setMatrix] = useState<Loaded>({ state: "loading" });
  const [versions, setVersions] = useState<ProviderVersion[]>([]);
  const [choices, setChoices] = useState<MainAgentChoice[]>([]);
  // An error must not look like an empty list of providers.
  const [choicesError, setChoicesError] = useState<string | null>(null);
  const [choicesLoaded, setChoicesLoaded] = useState(false);
  const [versionsLoaded, setVersionsLoaded] = useState(!api.providerVersions);
  const [probe, setProbe] = useState<ProbeRun>(IDLE);
  const syncStarted = useRef(false);

  const refreshChoices = useCallback(() => api.mainAgents().then(
    (loaded) => {
      setChoices(loaded);
      setChoicesError(null);
    },
    (failure: unknown) => {
      setChoices([]);
      setChoicesError(message(failure));
    },
  ).finally(() => setChoicesLoaded(true)), [api]);

  const refreshVersions = useCallback(() => {
    api.providerVersions?.().then(setVersions, (failure: unknown) =>
      setProbe((run) => ({ ...run, error: message(failure) }))).finally(() => setVersionsLoaded(true));
  }, [api]);

  useEffect(() => {
    api.probeMatrix().then(
      (loaded) => setMatrix({ state: "ready", matrix: loaded }),
      (failure: unknown) => setMatrix({ state: "error", message: message(failure) }),
    );
    void refreshChoices();
  }, [api, refreshChoices]);

  const syncVersions = useCallback((provider: string | null, action: VersionAction) => {
    if (!api.syncProviders) return;
    setProbe({ ...IDLE, running: true, lines: ["Checking adapter versions…"] });
    const stop = api.onProbeProgress((line) => setProbe((run) => ({ ...run, lines: [line] })));
    api.syncProviders(provider, action).then((loaded) => {
      setMatrix({ state: "ready", matrix: loaded });
      setProbe(IDLE);
      void refreshChoices();
    }, (failure: unknown) => setProbe((run) => ({ ...run, running: false, error: message(failure) })))
      .finally(() => { stop(); refreshVersions(); });
  }, [api, refreshVersions, refreshChoices]);

  useEffect(() => {
    refreshVersions();
    const stop = api.onVersionsChanged?.(() => {
      refreshVersions();
      void refreshChoices();
      api.probeMatrix().then((loaded) => setMatrix({ state: "ready", matrix: loaded }), () => undefined);
    });
    if (!syncStarted.current) {
      syncStarted.current = true;
      syncVersions(null, "background");
    }
    return stop;
  }, [api, refreshVersions, refreshChoices, syncVersions]);

  const runProbe = (provider: string | null) => {
    setProbe({ ...IDLE, running: true, provider });
    const stop = api.onProbeProgress((line) => setProbe((run) => ({ ...run, lines: [...run.lines, line] })));
    return api.runProbe(provider).then(
      (loaded) => {
        stop();
        refreshVersions();
        setMatrix({ state: "ready", matrix: loaded });
        setProbe(IDLE);
        void refreshChoices();
        return loaded.providers.find(row => row.provider === provider);
      },
      (failure: unknown) => {
        stop();
        setProbe((run) => ({ ...run, running: false, error: message(failure) }));
      },
    );
  };

  return { matrix, versions, choices, choicesError, choicesLoaded, loaded: choicesLoaded && versionsLoaded, probe, refreshChoices, syncVersions, runProbe };
}
