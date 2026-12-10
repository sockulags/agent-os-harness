import type { Api } from "./api";
import { SAMPLE_CHOICES, SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { SAMPLE_ROWS } from "./fixtures/sample-sidebar";
import { SAMPLE_MEDIA_THREAD } from "./fixtures/sample-media";

const SKETCHES: Record<string, string> = import.meta.glob("./fixtures/media/*.png", { eager: true, query: "?url", import: "default" });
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
  // `?glass` previews the see-through window; the screenshot script paints a desktop behind it.
  windowShell: async () => ({ glass: new URLSearchParams(window.location.search).has("glass"), customFrame: true }),
  listThreads: async () => (new URLSearchParams(window.location.search).has("empty") ? [] : SAMPLE_ROWS),
  renameThread: async () => undefined,
  pinThread: async () => undefined,
  archiveThread: async () => undefined,
  stopThread: async () => undefined,
  openThreadFolder: async () => undefined,
  threadView: async () => (new URLSearchParams(window.location.search).has("media") ? SAMPLE_MEDIA_THREAD : SAMPLE_THREAD),
  listFolders: sampleListFolders,
  startThread: async () => SAMPLE_META.id,
  sendMessage: async () => undefined,
  saveAttachment: async (file) => ({ path: `C:\\Users\\lucas\\.harness\\media\\${file.name}`, kind: file.type.startsWith("image/") ? "image" : "file", bytes: file.size }),
  // The sample sketches by file name; any other path shows as missing.
  mediaSrc: (path) => SKETCHES[`./fixtures/media/${path.split("\\").pop() ?? ""}`] ?? path,
  openMedia: async () => undefined,
  revealMedia: async () => undefined,
  changeChoice: async (_id, choice) => {
    SAMPLE_THREAD.meta = { ...SAMPLE_THREAD.meta, ...choice };
  },
  stopTurn: async () => undefined,
  stopWorker: async () => undefined,
  undoSetting: async () => undefined,
  answerCard: async () => undefined,
  settingsPage: async () => SAMPLE_SETTINGS,
  preferences: async () => "UI and sketches to Claude, backend to Codex.\nAlways review on another provider than the builder.",
  savePreferences: async () => undefined,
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
