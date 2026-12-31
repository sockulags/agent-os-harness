import { sampleFiles } from "./fixtures/sample-files";
import { reviewPreview } from "./fixtures/sample-changes";
import { questionsShown, SAMPLE_SET } from "./fixtures/sample-questions";
import { projectThread, sampleProjects, sampleRows } from "./fixtures/sample-projects";
import { sampleAutomations } from "./fixtures/sample-automations";
import { renderExample, visualThread } from "./fixtures/sample-visual";
import type { ProjectMemory } from "./contracts/ProjectMemory";
import type { Api } from "./api";
import type { ThreadItem } from "./contracts/ThreadItem";
import { isPermission } from "./pages/ThreadItems";
import { waitingCards } from "./pages/waiting";
import type { Role } from "./contracts/Role";
import { SAMPLE_CHOICES, SAMPLE_META } from "./fixtures/sample-thread";
import { projectPull, SAMPLE_THREAD } from "./fixtures/preview-thread";
import { CHECKOUT_THREAD, SAMPLE_ROWS } from "./fixtures/sample-sidebar";
import { SAMPLE_MEDIA_THREAD } from "./fixtures/sample-media";

const SKETCHES: Record<string, string> = import.meta.glob("./fixtures/media/*.png", { eager: true, query: "?url", import: "default" });
import { sampleListFolders } from "./fixtures/sample-folders";
import { SAMPLE_RESOURCES } from "./fixtures/sample-resources";
import { SAMPLE_FIELDS, SAMPLE_SETTINGS } from "./fixtures/sample-settings";
import { SAMPLE_MATRIX } from "./sample-matrix";
import { sampleBackup } from "./fixtures/sample-backup";
import { sampleStorage } from "./fixtures/sample-storage";
import { sampleUsage } from "./fixtures/sample-usage";
import { sampleTokens } from "./fixtures/sample-tokens";
import { tinySpeech } from "./dictation/speech";
import { sampleSpeech } from "./fixtures/sample-speech";

const previewMaps = new Map<string, import("./contracts/MapStatus").MapStatus>();
const previewMemory = new Map<string, ProjectMemory>();
const sampleRoutes = new Map<string, string>();
const sampleHolds = new Set<string>();
const sampleUndone = new Set<string>();
const holdUpdates = new Set<(id: string) => void>();
import { previewSkills } from "./fixtures/previewSkills";
let previewThread = SAMPLE_META.id;
// Someone who starts Squad the first time has none.
const hasAddons = !new URLSearchParams(location.search).has("empty");
let previewAddons = { slides: hasAddons, handsFree: hasAddons };
let previewRows = sampleRows();
const previewAnswers = new Map<string, string>();
const checkoutCards = SAMPLE_ROWS.find(({ meta }) => meta.id === CHECKOUT_THREAD)?.decisions ?? [];
// Two threads finished since the user last looked.
for (const id of ["t9", "p1-api"]) localStorage.setItem(`harness.thread.${id}.result`, "earlier");
const sampleRoles: Role[] = ["reader", "builder", "verifier", "reviewer", "judge"];

const STREAM_REPLY = Array.from({ length: 12 }, (_, index) => [
  `## Step ${index + 1}`,
  "The postcode field now keeps leading zeros, so `01234` is saved as text and **not** as a number.",
  "- Checked `src/forms/address.ts` and the mobile layout\n- Ran the form tests\n- Updated the docs",
  "```ts\nexport const zip = (code: string) => code.trim();\n```",
  "| Field | Before | After |\n| --- | --- | --- |\n| postcode | 1234 | 01234 |",
].join("\n\n")).join("\n\n");

/** Used by `pnpm dev` in a plain browser, where there is no Rust core. */
let previewValues = SAMPLE_SETTINGS.values;
let previewPermissions = SAMPLE_SETTINGS.commandPermissions;

/** Codex works here, as in the sample threads that use it, but stops late. */
const previewMatrix = { ...SAMPLE_MATRIX, providers: SAMPLE_MATRIX.providers.map((report) => report.provider !== "codex" ? report : {
  ...report, gateMode: "default",
  checks: report.checks.map((check) => check.id === "cancel" ? { ...check, status: "fail" as const, detail: "still running 12 s after stop" } : check.status === "fail" ? { ...check, status: "pass" as const, detail: "" } : check),
}) };

export const previewApi: Api = {
  appVersion: async () => "0.0.1-preview",
  probeMatrix: async () => (new URLSearchParams(window.location.search).has("empty") ? null : previewMatrix),
  themeOverride: async () => null,
  providerUsage: async () => [],
  tokenUse: async () => sampleTokens,
  // A real read starts the provider's CLI and takes a few seconds.
  refreshProviderUsage: (provider) => new Promise((done) => setTimeout(() => done(sampleUsage(provider)), 1200)),
  defaultTrust: async () => "standard",
  mainAgents: async () => SAMPLE_CHOICES,
  // `?glass` previews the see-through window; the screenshot script paints a desktop behind it.
  windowShell: async () => ({ glass: new URLSearchParams(window.location.search).has("glass"), customFrame: true }),
  listThreads: async () => {
    const query = new URLSearchParams(window.location.search);
    if (query.has("empty")) return [];
    // The sample thread asks something, and its row says so.
    const asks = query.get("thread") === SAMPLE_META.id ? waitingCards(await previewApi.threadView(SAMPLE_META.id)).filter(({ worker }) => !worker) : [];
    if (asks.length) return previewRows.map(row => row.meta.id !== SAMPLE_META.id ? row
      : { ...row, status: "waiting", questions: asks.length, decisions: asks.map(({ card }) => ({ ...card, reviewInThread: isPermission(card) || card.steps.length > 0, steps: card.steps.length ? card.steps : undefined })) });
    if (!query.has("visual")) return previewRows;
    const { meta } = visualThread(query.get("thread") ?? "lookup");
    return SAMPLE_ROWS.map(row => row.meta.id === SAMPLE_META.id ? { ...row, meta, status: "idle" } : row);
  },
  renameThread: async () => undefined,
  markThread: async (id, done) => {
    previewRows = previewRows.map(row => row.meta.id === id ? { ...row, status: done ? "done" : "idle" } : row);
  },
  pinThread: async () => undefined,
  archiveThread: async (id) => { previewRows = previewRows.filter(row => row.meta.id !== id); },
  searchThreads: async (words) => previewRows.filter(({ meta }) => meta.id === "t9" || meta.id === "t4").filter(() => "the receipts keep their colours in print".includes(words.toLowerCase()))
    .map(({ meta }) => ({ id: meta.id, excerpt: "…so the receipts keep their colours in print, also in the dark theme…" })),
  restoreThread: async (id) => { previewRows = SAMPLE_ROWS.filter(row => row.meta.id === id || previewRows.includes(row)); },
  deleteThread: async () => undefined,
  ...sampleStorage,
  ...sampleBackup,
  ...sampleAutomations,
  ...sampleProjects,
  speech: sampleSpeech,
  dictation: new URLSearchParams(location.search).get("dictate") === "live" ? tinySpeech(sampleSpeech.onHidden) : sampleSpeech,
  appHealth: async () => ({
    problems: new URLSearchParams(window.location.search).has("broken") ? ["Threads are unavailable: could not start the MCP server: the address is in use"] : [],
    diagnostics: "Squad preview",
  }),
  stopThread: async () => undefined,
  pauseThread: async () => {
    sampleHolds.add(previewThread);
    holdUpdates.forEach((refresh) => refresh(previewThread));
  },
  resumeThread: async () => {
    sampleHolds.delete(previewThread);
    holdUpdates.forEach((refresh) => refresh(previewThread));
  },
  undoBuilder: async () => {
    sampleUndone.add(previewThread);
    holdUpdates.forEach((refresh) => refresh(previewThread));
  },
  openThreadFolder: async () => undefined,
  checkpoints: async (_id, action) => ({
    points: ["20261213103000000-a-b", "20261213101000000-a-a"],
    diff: action.kind === "compare" && action.point !== action.latest ? "-const zip = Number(code);\n+const zip = code;" : "",
    folder: action.kind === "fork" ? "Example checkout" : null,
  }),
  conflicts: async () => new URLSearchParams(window.location.search).has("conflicts") ? [{
    path: "crates/contracts/src/address.rs", contract: true, threads: [
      { id: SAMPLE_META.id, title: SAMPLE_META.title }, { id: "t4", title: "Move the PDF export to a background worker" },
    ],
  }] : [],
  projectMap: async (id, choice) => {
    const folder = previewRows.find(row => row.meta.id === id)?.meta.project;
    if (!folder) throw new Error("No folder");
    if (choice === "Enable") previewMaps.set(folder, "Enabled");
    if (choice === "Decline" && !previewMaps.has(folder)) previewMaps.set(folder, "Declined");
    return previewMaps.get(folder) ?? "Ask";
  },
  projectMemory: async (id, change) => {
    const folder = previewRows.find(row => row.meta.id === id)?.meta.project;
    if (!folder) throw new Error("No folder");
    const memory = previewMemory.get(folder) ?? { revision: 0, entries: [] };
    if (!change) return memory;
    if (change.revision !== memory.revision) throw new Error("Folder memory changed.");
    const entries = [...memory.entries];
    const index = change.index ?? entries.length;
    if (change.text === null) entries.splice(index, 1);
    else entries[index] = { source: id, date: new Date().toISOString(), text: change.text };
    const next = { revision: memory.revision + 1, entries };
    previewMemory.set(folder, next);
    return next;
  },
  folderPulls: async (ids) => Object.fromEntries(ids.map((id, index) => {
    const pull = (number: number, blocked: string | null) => ({ number, title: "Sample", blocked, url: "" });
    return [id, { name: "", path: "", repository: "", problem: null, pulls: index === 0 ? [pull(42, null)] : index === 1 ? [pull(17, "Checks failed"), pull(18, null)] : index === 4 ? [pull(42, null)] : [] }];
  })),
  gitProject: async (id) => projectPull(previewRows.find(({ meta }) => meta.id === id)?.meta.project) ?? ({
    repository: "studio/my-store", branch: "address",
    pulls: [{ number: 42, title: "Keep the postcode when changing country", branch: "address",
      head: "a".repeat(40), base: "main", fork: false, blocked: null, dependsOn: null, issues: [32],
      body: "Keep the current address when the country changes. Validate it when the user leaves the field.",
      checks: ["Windows · SUCCESS", "Linux · SUCCESS"] }],
  }),
  gitSearchIssues: async (_, query) =>
    "Preserve the address".toLowerCase().includes(query.toLowerCase())
      ? [{ number: 32, title: "Preserve the address" }]
      : [],
  gitMerge: async () => {
    throw new Error("Merging is unavailable in the sample project.");
  },
  gitIssue: async (_, number) => ({ number, title: "Preserve the address", body: "Switching country clears the postcode.", comments: [] }),
  gitDiff: async () => "diff --git a/address.ts b/address.ts\n@@ -12 +12 @@\n-resetAddress()\n+validatePostcode()",
  projectContext: async (id) => ({
    allowedProviders: ["claude", "codex"],
    availableProviders: ["claude", "codex"],
    canOverride: true,
    pendingServers: [],
    checks: { forms: "pnpm test forms" },
    guidance: { "AGENTS.md": "Run the forms checks before submitting changes.", ".agent-os/verify/verify.md": "Enter a postcode and tab to the country field." },
    routes: sampleRoles.map((role) => {
      const overrideProvider = sampleRoutes.get(id + role) ?? null;
      const provider = overrideProvider ?? (role === "builder" ? "codex" : "claude");
      return {
        role, overrideProvider,
        assignment: { role, provider, model: null, thoughtLevel: null },
        reason: overrideProvider ? "Selected for this session." : role === "builder" ? "Project default for building." : "Uses the main agent’s provider.",
      };
    }),
  }),
  overrideRoute: async (id, role, provider) => {
    if (provider) sampleRoutes.set(id + role, provider);
    else sampleRoutes.delete(id + role);
  },
  reviewArtifact: async (_id, run, path) => {
    if (run === "lost-postcode" && path === "baseline/forms.txt") return { kind: "text", content: "Saved postcode: 150" };
    if (run === "lost-postcode" && path === "treatment/forms.txt") return { kind: "text", content: "Saved postcode: 0150" };
    throw new Error("Evidence unavailable: " + path);
  },
  ...reviewPreview,
  threadReview: async (id) => id === CHECKOUT_THREAD ? {
    run: "address-migration", scope: "Saved addresses at checkout", files: [],
    summary: null, claims: [], decisions: [], reviews: [], warnings: [],
  } : new URLSearchParams(window.location.search).has("visual") ? {
    run: "lookup", scope: "Example measurements", files: [],
    summary: "Median lookup time fell from 86 to 32 ms in the example.",
    claims: [{ claim: "The median fell by 54 ms", verdict: "VERIFIED", check: "86 ms minus 32 ms", artifacts: [] }],
    decisions: [], reviews: [], warnings: [],
  } : id !== SAMPLE_META.id ? {
    run: "sample", scope: "", files: id === "p1-chat" ? [] : id === "p1-codes" ? ["src/codes.ts", "src/codes.test.ts"] : ["src/receipts/theme.css", "src/receipts/theme.test.ts"],
    summary: null, claims: [], decisions: [], reviews: [], warnings: [],
  } : ({
    run: "lost-postcode",
    verification: { status: "blocked", outcome: "Keep the postcode when submitting a Norwegian address", revision: null,
      criteria: ["A postcode starting with zero survives submission", "Mobile checkout keeps the same layout"], retired: [] },
    scope: "Current checkout since the run began. May include other edits.",
    files: ["public/postcode.png", "src/forms/legacy.ts", "src/forms/serialize.test.ts", "src/forms/serialize.ts"],
    summary: "The address form keeps the postcode when submitting a Norwegian address.",
    claims: [{ claim: "A postcode starting with zero survives submission", verdict: "VERIFIED", check: "pnpm vitest run src/forms", artifacts: [{ side: "before", path: "baseline/forms.txt" }, { side: "after", path: "treatment/forms.txt" }] },
      { claim: "Mobile checkout keeps the same layout", verdict: "INCONCLUSIVE", check: "Compare the mobile screenshots", artifacts: [{ side: "after", path: "treatment/mobile.png" }] }],
    decisions: ["Exclude only the promo code field from submitted addresses."],
    reviews: [],
    warnings: [],
  }),
  threadView: async (id) => {
    previewThread = id;
    const inProject = projectThread(id);
    if (inProject) return inProject;
    if (id === CHECKOUT_THREAD) {
      const row = previewRows.find(item => item.meta.id === id);
      if (!row) throw new Error("Checkout preview is unavailable");
      return {
        ...SAMPLE_THREAD,
        meta: row.meta,
        items: checkoutCards.map(card => ({
          type: "card" as const, id: card.id, question: card.question, options: card.options,
          recommended: card.recommended, answer: previewAnswers.get(card.id) ?? null, dismissed: false, auto: false, at: row.lastActivity,
          steps: card.reviewInThread ? [
            "Migrate existing addresses to the saved address list.",
            "Verify that customers can select a saved address at checkout.",
          ] : [],
        })),
        run: {
          ...SAMPLE_THREAD.run, run: "address-migration", journey: "something-new",
          stage: "feature", stages: ["feature"], tasks: false, planApproved: false, planRevision: 0, userPaused: sampleHolds.has(id),
        },
        plan: [], workers: [], subagents: [], queued: [], queueRevision: 0, now: null, turnRunning: false,
        turnStartedAt: null, lastActivityAt: row.lastActivity, context: null, inputTokens: 0, outputTokens: 0,
      };
    }
    if (sampleHolds.has(id)) return {
      ...SAMPLE_THREAD,
      run: { ...SAMPLE_THREAD.run, userPaused: true },
      turnRunning: false,
      workers: SAMPLE_THREAD.workers.map(w => ({ ...w, state: w.state === "running" || w.state === "queued" ? "stopped" : w.state })),
      ...(sampleUndone.has(id) ? {} : { undoBuilder: "w1" }),
    };
    const query = new URLSearchParams(window.location.search);
    if (query.has("visual")) return visualThread(id);
    if (query.has("graph")) return {
      ...SAMPLE_THREAD, workers: SAMPLE_THREAD.workers.slice(0, 1).map(worker => ({ ...worker, state: "failed", title: "Save postal codes as text", group: "build" })),
      subagents: [], graph: [
        { task: { id: "build", text: "Save postal codes as text", dependsOn: [], status: null }, status: "failed", owner: "w1", waiting: [], retry: true },
        { task: { id: "docs", text: "Document the format", dependsOn: [], status: "completed" }, status: "completed", owner: null, waiting: [], retry: false },
        { task: { id: "test", text: "Check saved addresses", dependsOn: ["build", "docs"], status: null }, status: "blocked", owner: null, waiting: ["build"], retry: false },
      ],
    };
    if (query.has("failures")) return {
      ...SAMPLE_THREAD, repeatedFailure: { title: "Check forms", count: 3, worker: "w2" },
    };
    if (query.has("media")) return SAMPLE_MEDIA_THREAD;
    if (query.has("stream")) return { ...SAMPLE_THREAD, turnRunning: true, live: null };
    if (questionsShown()) return {
      ...SAMPLE_THREAD, turnRunning: false, live: null,
      items: [
        ...SAMPLE_THREAD.items.filter((item) => item.type !== "card"),
        { type: "card" as const, id: "card-set", question: `4 questions, first: ${SAMPLE_SET.questions[0]?.question}`, options: [], recommended: null, set: SAMPLE_SET, answer: null, dismissed: false, auto: false, at: new Date().toISOString(), steps: [] },
      ],
    };
    // `?steer` previews spec 73: a message the user added while the turn ran.
    if (query.has("steer"))
      return {
        ...SAMPLE_THREAD,
        items: [
          ...SAMPLE_THREAD.items,
          { type: "user" as const, at: "2026-12-10T14:03:00.000Z", text: "Check the postcode field on the mobile layout too.", attachments: [], steered: true },
        ],
      };
    // `?plan` previews spec 71: a plan to approve, the context meter, and a thread that seems stuck.
    if (query.has("plan"))
      return {
        ...SAMPLE_THREAD,
        turnRunning: false,
        stalled: query.has("stuck"),
        interrupted: query.has("interrupted"),
        lastActivityAt: new Date(Date.now() - 12 * 60_000).toISOString(),
        items: [
          ...SAMPLE_THREAD.items.filter((item) => item.type !== "card"),
          {
            type: "card" as const,
            id: "card-plan",
            question: "Move the postcode check after the country step and cover it with a test.",
            options: ["Run it"],
            answer: null,
            dismissed: false,
            at: new Date(Date.now() - 3 * 60_000).toISOString(),
            recommended: "Run it",
            steps: [
              "Reader (Claude): find every step that checks the postcode",
              "Builder (Codex): move the check after the country step",
              "Builder (Codex): add a test for a Norwegian postcode",
              "Reviewer (Claude): review the change",
              "Run the forms tests",
            ],
            auto: false,
          },
        ],
      };
    // `?live` previews spec 69: words on their way, a question with options, a waiting message.
    if (query.has("live"))
      return {
        ...SAMPLE_THREAD,
        turnStartedAt: new Date(Date.now() - 83_000).toISOString(),
        items: [
          ...SAMPLE_THREAD.items.filter((item) => item.type !== "card"),
          {
            type: "card" as const,
            id: "card-7",
            question: "The postcode check runs before the country is set. Which fix should the builder take?",
            options: ["Move the check after the country step", "Keep the order and default the country to Sweden", "Ask the form team first"],
            answer: null,
            dismissed: false,
            at: new Date(Date.now() - 4 * 60_000).toISOString(),
            recommended: "Move the check after the country step",
            steps: [],
            auto: false,
          },
        ],
        live: { thought: false, text: "While you decide: the same order bug is in `contact-step.tsx`, where the phone number is checked before" },
        queued: ["Also run the e2e tests for the address step"],
      };
    // Every other row opens as a short thread of its own, in the state that its row tells.
    const row = id === SAMPLE_META.id ? undefined : previewRows.find(({ meta }) => meta.id === id);
    if (row) return {
      ...SAMPLE_THREAD, meta: row.meta, plan: [], workers: [], subagents: [], queued: [], now: row.now ?? null,
      turnRunning: row.status === "running", turnStartedAt: row.turnStartedAt ?? null, lastActivityAt: row.lastActivity,
      run: { ...SAMPLE_THREAD.run, run: "", stage: "", stages: [], tasks: false },
      items: [
        { type: "user" as const, at: row.lastActivity, text: `${row.meta.title}.`, attachments: [], steered: false },
        ...(row.status === "stuck" ? [{ type: "error" as const, message: row.problem ?? "The agent stopped." }]
          : row.status === "running" ? [] : [{ type: "agent" as const, text: `${row.result ?? "Done, and the tests pass"}.`, at: row.lastActivity, media: [], diffs: [{ path: "src/receipts/theme.css", added: 24, removed: 6, patch: "@@ -1 +1 @@\n-color: #111;\n+color: var(--ink);" }, { path: "src/receipts/theme.test.ts", added: 18, removed: 0, patch: "@@ -0,0 +1 @@\n+it(\"follows the system theme\", () => {});" }] }]),
      ],
    };
    return SAMPLE_THREAD;
  },
  listFolders: sampleListFolders,
  // `?elsewhere` previews a thread whose folder is gone.
  folderTrouble: async (path) => new URLSearchParams(window.location.search).has("elsewhere")
    ? `${path} is not on this computer. You can read the thread. To continue it, put the folder back or connect its drive.` : null,
  startThread: async () => SAMPLE_META.id,
  sendMessage: async () => undefined,
  sendLater: async () => undefined,
  saveAttachment: async (file) => ({ path: `C:\\Users\\you\\.harness\\media\\${file.name}`, kind: file.type.startsWith("image/") ? "image" : "file", bytes: file.size }),
  // The sample sketches by file name; any other path shows as missing.
  renderSrc: (id: string) => id === "comparison" ? renderExample : `render://localhost/${id}`,
  mediaSrc: (path) => SKETCHES[`./fixtures/media/${path.split("\\").pop() ?? ""}`] ?? path,
  previewHtml: async () => "preview-id",
  openMedia: async () => undefined,
  revealMedia: async () => undefined,
  changeChoice: async (_id, choice) => {
    SAMPLE_THREAD.meta = { ...SAMPLE_THREAD.meta, ...choice };
  },
  stopTurn: async () => [],
  steerTurn: async () => undefined,
  unqueueMessage: async () => null,
  dismissCard: (id, card) => previewApi.answerCard(id, card, ""),
  ...previewSkills,
  rerunThread: async () => SAMPLE_META.id,
  switchMainAgent: async () => undefined,
  checkForUpdates: async () => { throw new Error("Updates are unavailable in preview."); },
  updateReady: async () => (new URLSearchParams(window.location.search).has("update") ? "0.4.5" : null),
  updateNotes: async () => "- Threads start faster.\n- Fixed a message that could be sent twice.",
  restartToUpdate: async () => undefined,
  stopWorker: async () => undefined,
  messageWorker: async () => undefined,
  restartWorker: async () => undefined,
  compactThread: async () => undefined,
  undoSetting: async () => undefined,
  answerCard: async (id, card, answer) => {
    previewAnswers.set(card, answer);
    previewRows = previewRows.map(row => {
      if (row.meta.id !== id || !row.decisions?.some(item => item.id === card)) return row;
      const decisions = row.decisions.filter(item => item.id !== card);
      return { ...row, decisions, questions: decisions.length, status: decisions.length ? "waiting" : "running" };
    });
    holdUpdates.forEach(refresh => refresh(id));
  },
  settingsPage: async () => ({ ...SAMPLE_SETTINGS, values: previewValues, commandPermissions: previewPermissions }),
  settingFields: async () => SAMPLE_FIELDS,
  preferences: async () => "UI and sketches to Claude, backend to Codex.\nAlways review on another provider than the builder.",
  savePreferences: async () => undefined,
  addons: async () => previewAddons,
  changeSetting: async (key, value) => {
    if (key.startsWith("dictation.")) previewValues = previewValues.map(row => row.key === key ? { ...row, value, inFile: true } : row);
    if (key.startsWith("addons.")) previewAddons = { ...previewAddons, [key.slice(7)]: value === "true" };
    if (!key.startsWith("gate.permissions.")) return;
    previewPermissions = previewPermissions.map(row =>
      key === "gate.permissions." + row.category
        ? { ...row, selected: value === "allow" || value === "deny" || value === "ask" ? value : null } : row,
    );
  },
  undoSettingChange: async () => undefined,
  resources: async () => SAMPLE_RESOURCES,
  stopProcess: async () => undefined,
  runProbe: async () => previewMatrix,
  onProbeProgress: () => () => undefined,
  files: sampleFiles((id) => holdUpdates.forEach((refresh) => refresh(id))),
  onThreadChanged: (refresh) => {
    holdUpdates.add(refresh);
    return () => { holdUpdates.delete(refresh); };
  },
  // `?stream` writes a long reply word by word, as a running turn does, to measure streaming.
  onThreadLive: (callback) => {
    if (!new URLSearchParams(window.location.search).has("stream")) return () => undefined;
    const words = STREAM_REPLY.split(/(?<= )/);
    let shown = 0;
    const timer = setInterval(() => {
      shown = Math.min(words.length, shown + 3);
      callback({ id: previewThread, live: { thought: false, text: words.slice(0, shown).join("") } });
      if (shown === words.length) shown = 0;
    }, 120);
    return () => clearInterval(timer);
  },
  onUpdateReady: () => () => undefined,
  onOpenThread: () => () => undefined,
};

const { threadView } = previewApi;
/** What was answered in the preview stays answered. */
const withAnswers = (item: ThreadItem): ThreadItem => item.type !== "card" || !previewAnswers.has(item.id) ? item
  : { ...item, answer: previewAnswers.get(item.id) ?? null, dismissed: previewAnswers.get(item.id) === "" };
previewApi.threadView = async (id) => {
  const view = await threadView(id);
  return { ...view, items: view.items.map(withAnswers) };
};
