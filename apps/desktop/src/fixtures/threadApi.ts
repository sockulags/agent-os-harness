import { vi } from "vitest";
import type { Api } from "../api";
import type { ThreadView } from "../contracts/ThreadView";
import { sampleListFolders } from "./sample-folders";
import { SAMPLE_CHOICES, SAMPLE_META, SAMPLE_THREAD } from "./sample-thread";

export function api(view: ThreadView = SAMPLE_THREAD, overrides: Partial<Api> = {}): Api {
  return {
    appVersion: async () => "1.2.3",
    probeMatrix: async () => null,
    themeOverride: async () => null,
    defaultTrust: async () => "standard",
    mainAgents: async () => SAMPLE_CHOICES,
    windowShell: async () => ({ glass: false, customFrame: false }),
    renameThread: async () => undefined,
    markThread: async () => undefined,
    pinThread: async () => undefined,
    archiveThread: async () => undefined,
    stopThread: async () => undefined,
    openThreadFolder: async () => undefined,
    listThreads: async () => [{ meta: SAMPLE_META, status: "running", questions: 0, lastActivity: SAMPLE_META.createdAt, older: false }],
    threadView: async () => view,
    listFolders: sampleListFolders,
    startThread: vi.fn(async () => SAMPLE_META.id),
    sendMessage: vi.fn(async () => undefined),
    saveAttachment: vi.fn(async (file: File) => ({ path: `C:\\media\\${file.name}`, kind: "image" as const, bytes: file.size })),
    renderSrc: (id: string) => `render://localhost/${id}`,
    renderLog: async () => undefined,
    mediaSrc: (path: string) => `media://${path}`,
    previewHtml: vi.fn(async () => "preview-id"),
    openMedia: vi.fn(async () => undefined),
    revealMedia: vi.fn(async () => undefined),
    changeChoice: vi.fn(async () => undefined),
    stopTurn: vi.fn(async () => []),
    steerTurn: vi.fn(async () => undefined),
    unqueueMessage: vi.fn(async () => ({ text: "Also check the tests", attachments: [] })),
    dismissCard: vi.fn(async () => undefined),
    stopWorker: vi.fn(async () => undefined),
    messageWorker: vi.fn(async () => undefined),
    restartWorker: vi.fn(async () => undefined),
    compactThread: vi.fn(async () => undefined),
    undoSetting: vi.fn(async () => undefined),
    preferences: async () => "",
    savePreferences: async () => undefined,
    settingsPage: async () => {
      throw new Error("no settings in this test");
    },
    changeSetting: async () => undefined,
    undoSettingChange: async () => undefined,
    skills: async () => [{name:"bug-fix", description:"Bug fix"}, {name:"investigation",description:"Investigation"}].map(skill=>({...skill, id:skill.name, enabled:true, source:"Harness", draft:false, versions:1, github:null})),
    readSkill: async () => "",
    changeSkill: async () => undefined,
    resources: async () => ({ rows: [], sampleSeconds: 2 }),
    stopProcess: async () => undefined,
    answerCard: vi.fn(async () => undefined),
    onThreadChanged: () => () => undefined,
    onThreadLive: () => () => undefined,
    rerunThread: vi.fn(async () => "t-new"),
    switchMainAgent: vi.fn(async () => undefined),
    checkForUpdates: async () => null,
    updateReady: async () => null,
    restartToUpdate: async () => undefined,
    onUpdateReady: () => () => undefined,
    onOpenThread: () => () => undefined,
    runProbe: vi.fn(async () => {
      throw new Error("no probe in this test");
    }),
    onProbeProgress: () => () => undefined,
    ...overrides,
  };
}
