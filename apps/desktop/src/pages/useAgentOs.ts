import { useCallback, useEffect, useRef, useState } from "react";
import type { Api } from "../api";
import type { AgentOsSource } from "../contracts/AgentOsSource";
import type { PlaybookCommand } from "../contracts/PlaybookCommand";

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export function useAgentOs(api: Api, visible: boolean, reloadSettings: () => Promise<void>) {
  const [source, setSource] = useState<AgentOsSource | null>(null);
  const [busy, setBusy] = useState<"main" | "current" | null>(null);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const [playbooks, setPlaybooks] = useState<PlaybookCommand[]>([]);
  const request = useRef(0);

  // The composer can stay mounted while Settings changes the checkout.
  useEffect(() => {
    let current = true;
    api.playbookCommands().then(
      entries => { if (current) setPlaybooks(entries); },
      () => { if (current) setPlaybooks([]); },
    );
    return () => { current = false; };
  }, [api, source?.commit, source?.folder]);

  const refresh = useCallback(async () => {
    const id = ++request.current;
    setProblem("");
    setNotice("");
    try {
      const loaded = await api.agentOsSource();
      if (request.current === id) setSource(loaded);
    } catch (error) {
      if (request.current === id) setProblem(message(error));
    }
  }, [api]);

  useEffect(() => {
    if (visible) void refresh();
  }, [visible, refresh]);

  const fetchVersion = async (useMain: boolean) => {
    if (busy) return;
    setBusy(useMain ? "main" : "current");
    setProblem("");
    setNotice("");
    try {
      const next = await api.fetchAgentOs(useMain);
      // A settings read started before the fetch finished may still be in flight.
      ++request.current;
      setSource(next);
      if (!next.problem) {
        setNotice(useMain ? "Main is ready for new threads." :
          next.commit === source?.commit ? "Already up to date." : "Updated for new threads.");
      }
      if (useMain) await reloadSettings();
    } catch (error) {
      setProblem(message(error));
    } finally {
      setBusy(null);
    }
  };

  return { source, busy, notice, problem, playbooks, refresh, fetchVersion };
}
