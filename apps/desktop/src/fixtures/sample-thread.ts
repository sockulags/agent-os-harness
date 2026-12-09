import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { ThreadMeta } from "../contracts/ThreadMeta";
import type { ThreadView } from "../contracts/ThreadView";

/** A recorded investigation in e-forms, as the core's thread view gives it. Invented data. */
export const SAMPLE_META: ThreadMeta = {
  id: "t20261208091500-a1b2c3d4",
  title: "Why does the address form lose the postcode?",
  provider: "claude",
  project: "C:\\code\\e-forms",
  createdAt: "2026-12-08T09:15:00.000Z",
  sessionId: "sess-1",
  model: "default",
  thoughtLevel: null,
  trust: "standard",
  pinned: false,
  archived: false,
};

export const SAMPLE_THREAD: ThreadView = {
  meta: SAMPLE_META,
  items: [
    { type: "user", text: "Why does the address form lose the postcode?" },
    {
      type: "turn",
      summary: "read 1 file · 1 search · read_playbook · begin_stage · thought · 1 refused",
      items: [
      {
        type: "activity",
        summary: "read_playbook",
        steps: [
          {
            type: "harnessTool",
            tool: "read_playbook",
            arguments: '{"path":"playbooks/investigation.md"}',
            result: "# Investigation\nLook before you change.",
          },
        ],
      },
      {
        type: "gate",
        rule: "edit",
        subject: "Edit src/forms/address.ts",
        decision: "refused",
        reason: "This run has not begun, so no file may change yet. Read the playbook file for the stage with read_playbook, then call begin_stage.",
      },
      {
        type: "activity",
        summary: "begin_stage",
        steps: [
          {
            type: "harnessTool",
            tool: "begin_stage",
            arguments: '{"journey":"it-is-broken","stage":"runtime-forensics","run":"lost-postcode"}',
            result: "stage begun. Keep the task list current and continue.",
          },
        ],
      },
      { type: "stage", run: "lost-postcode", journey: "it-is-broken", stage: "runtime-forensics" },
      {
        type: "activity",
        summary: "read 1 file · 1 search · thought",
        steps: [
          { type: "tool", id: "c1", title: "Read src/forms/address.ts", kind: "read", status: "completed" },
          { type: "tool", id: "c2", title: "grep -n postcode src/forms", kind: "search", status: "completed" },
          { type: "thought", text: "The serializer skips fields whose names end in 'code'." },
        ],
      },
      ],
    },
    {
      type: "agent",
      text: [
        "The postcode is dropped in serialize(): it skips every field whose name ends in \"code\", meant for promo codes. Renaming the check fixes it.",
        "",
        "```diff src/forms/serialize.ts",
        " export function serialize(form: FormData) {",
        "   return [...form.entries()]",
        '-    .filter(([name]) => !name.endsWith("code"))',
        '+    .filter(([name]) => name !== "promoCode")',
        "     .map(([name, value]) => [name, String(value)]);",
        " }",
        "```",
        "",
        "- Rename the check to the **one** field it is for.",
        "- Add a test that sends a postcode through.",
      ].join("\n"),
    },
    {
      type: "setting",
      change: {
        id: 4,
        at: "2026-12-08T10:12:00Z",
        thread: "t-20261208-0001",
        scope: "project",
        file: "C:/code/e-forms/.harness/settings.json",
        key: "checks.commands.forms",
        before: null,
        after: '"pnpm test forms"',
        reason: "The forms tests are the check for this kind of bug.",
        undoes: null,
      },
      undoneBy: null,
    },
    {
      type: "card",
      id: "card-1",
      question: "The agent wants to run `git push --force origin main`. Allow it?",
      options: ["Allow", "Refuse"],
      answer: null,
    },
  ],
  plan: ["playbooks/investigation.md", "Reproduce the lost postcode", "Find where it is dropped", "Answer"],
  workers: [
    {
      id: "w1",
      role: "builder",
      provider: "codex",
      title: "Fix the form and add a test",
      group: null,
      model: "gpt-5.5-codex",
      modelSet: true,
      state: "done",
      report: "Renamed the check to promoCode and added a test for the postcode.",
      files: ["src/forms/serialize.ts", "src/forms/serialize.test.ts"],
      items: [
        {
          type: "activity",
          summary: "1 edit · ran 1 command",
          steps: [
            { type: "tool", id: "b1", title: "Edit src/forms/serialize.ts", kind: "edit", status: "completed" },
            { type: "tool", id: "b2", title: "pnpm test serialize", kind: "execute", status: "completed" },
          ],
        },
        { type: "agent", text: "Renamed the check to promoCode and added a test for the postcode." },
      ],
      inputTokens: 9400,
      outputTokens: 610,
    },
    {
      id: "w2",
      role: "reviewer",
      provider: "claude",
      title: "Review the fix",
      group: null,
      model: null,
      modelSet: false,
      state: "running",
      report: null,
      files: [],
      items: [
        {
          type: "activity",
          summary: "read 1 file",
          steps: [{ type: "tool", id: "r1", title: "Read src/forms/serialize.ts", kind: "read", status: "completed" }],
        },
      ],
      inputTokens: 2100,
      outputTokens: 40,
    },
  ],
  run: {
    phase: "begun",
    run: "lost-postcode",
    journey: "it-is-broken",
    stage: "runtime-forensics",
    stages: ["runtime-forensics"],
    baseline: null,
    paused: false,
    tasks: true,
    openedStamp: null,
    begunStamp: null,
    edited: false,
    lastChangeMs: null,
    ending: false,
    followUps: 0,
    read: [],
    reviewerStarted: false,
  },
  turnRunning: true,
  inputTokens: 18200,
  outputTokens: 940,
};

export const SAMPLE_CHOICES: MainAgentChoice[] = [
  {
    provider: "claude",
    available: true,
    reason: null,
    mode: "default",
    models: [
      { id: "default", name: "Opus 5.5" },
      { id: "sonnet", name: "Sonnet 5.5" },
    ],
    allModels: [
      { id: "default", name: "Opus 5.5" },
      { id: "sonnet", name: "Sonnet 5.5" },
      { id: "haiku", name: "Haiku 5.5" },
    ],
    defaultModel: "default",
    thoughtLevels: [
      { id: "low", name: "Low" },
      { id: "medium", name: "Medium" },
      { id: "high", name: "High" },
    ],
    defaultThoughtLevel: "medium",
    reasoning: null,
  },
  {
    provider: "codex",
    available: true,
    reason: null,
    mode: "ask",
    models: [
      { id: "gpt-5.5-codex", name: "gpt-5.5-codex" },
      { id: "gpt-5.5", name: "gpt-5.5" },
    ],
    allModels: [
      { id: "gpt-5.5-codex", name: "gpt-5.5-codex" },
      { id: "gpt-5.5", name: "gpt-5.5" },
    ],
    defaultModel: "gpt-5.5-codex",
    thoughtLevels: [
      { id: "low", name: "Low" },
      { id: "medium", name: "Medium" },
      { id: "high", name: "High" },
    ],
    defaultThoughtLevel: "medium",
    reasoning: "high",
  },
  {
    provider: "gemini",
    available: false,
    reason: "the probe found it not ready: `agy` was not found on PATH",
    mode: null,
    models: [],
    allModels: [],
    defaultModel: null,
    thoughtLevels: [],
    defaultThoughtLevel: null,
    reasoning: null,
  },
];
