import type { Api } from "./api";
import { SAMPLE_CHOICES, SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { sampleListFolders } from "./fixtures/sample-folders";
import { SAMPLE_RESOURCES } from "./fixtures/sample-resources";
import { SAMPLE_SETTINGS, SAMPLE_SOURCE } from "./fixtures/sample-settings";
import { SAMPLE_MATRIX } from "./sample-matrix";

/** Used by `pnpm dev` in a plain browser, where there is no Rust core. */
export const previewApi: Api = {
  appVersion: async () => "0.0.1-preview",
  probeMatrix: async () => (new URLSearchParams(window.location.search).has("empty") ? null : SAMPLE_MATRIX),
  themeOverride: async () => null,
  defaultTrust: async () => "standard",
  mainAgents: async () => SAMPLE_CHOICES,
  listThreads: async () => [SAMPLE_META],
  threadView: async () => SAMPLE_THREAD,
  listFolders: sampleListFolders,
  startThread: async () => SAMPLE_META.id,
  sendMessage: async () => undefined,
  changeChoice: async (_id, choice) => {
    SAMPLE_THREAD.meta = { ...SAMPLE_THREAD.meta, ...choice };
  },
  stopTurn: async () => undefined,
  stopWorker: async () => undefined,
  undoSetting: async () => undefined,
  answerCard: async () => true,
  settingsPage: async () => SAMPLE_SETTINGS,
  changeSetting: async () => undefined,
  undoSettingChange: async () => undefined,
  agentOsSource: async () => SAMPLE_SOURCE,
  fetchAgentOs: async () => SAMPLE_SOURCE,
  resources: async () => SAMPLE_RESOURCES,
  stopProcess: async () => undefined,
  runProbe: async () => SAMPLE_MATRIX,
  onProbeProgress: () => () => undefined,
  onThreadChanged: () => () => undefined,
};
