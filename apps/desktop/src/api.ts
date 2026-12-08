import type { CapabilityMatrix } from "./contracts/CapabilityMatrix";
import type { MainAgentChoice } from "./contracts/MainAgentChoice";
import type { ThreadMeta } from "./contracts/ThreadMeta";
import type { ThreadView } from "./contracts/ThreadView";

/** What the UI needs from the Rust core. Tests and the browser preview pass their own. */
export interface Api {
  appVersion(): Promise<string>;
  probeMatrix(): Promise<CapabilityMatrix | null>;
  themeOverride(): Promise<unknown>;
  mainAgents(): Promise<MainAgentChoice[]>;
  listThreads(): Promise<ThreadMeta[]>;
  threadView(id: string): Promise<ThreadView>;
  startThread(provider: string, project: string | null, message: string): Promise<string>;
  sendMessage(id: string, message: string): Promise<void>;
  stopTurn(): Promise<void>;
  answerCard(card: string, answer: string): Promise<boolean>;
  /** Calls back with a thread's id whenever its ledger grows. Returns the unsubscribe. */
  onThreadChanged(callback: (id: string) => void): () => void;
}

export function inTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

export const tauriApi: Api = {
  appVersion: () => call<string>("app_version"),
  probeMatrix: () => call<CapabilityMatrix | null>("probe_matrix"),
  themeOverride: () => call<unknown>("theme_override"),
  mainAgents: () => call<MainAgentChoice[]>("main_agents"),
  listThreads: () => call<ThreadMeta[]>("list_threads"),
  threadView: (id) => call<ThreadView>("thread_view", { id }),
  startThread: (provider, project, message) => call<string>("start_thread", { provider, project, message }),
  sendMessage: (id, message) => call<void>("send_message", { id, message }),
  stopTurn: () => call<void>("stop_turn"),
  answerCard: (card, answer) => call<boolean>("answer_card", { card, answer }),
  onThreadChanged(callback) {
    let stop: (() => void) | null = null;
    let stopped = false;
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen<string>("thread-changed", (event) => callback(event.payload)).then((unlisten) => {
        if (stopped) unlisten();
        else stop = unlisten;
      }),
    );
    return () => {
      stopped = true;
      stop?.();
    };
  },
};
