import type { Api } from "../api";
import type { Automations } from "../contracts/Automations";
import type { PullWatch } from "../contracts/PullWatch";
import type { ScheduledThread } from "../contracts/ScheduledThread";
import { SAMPLE_META } from "./sample-thread";

const watch = (thread: string, number: number): PullWatch => ({
  repository: "studio/my-store", number, title: "Keep the postcode when changing country", thread,
  since: "2026-12-21T08:00:00.000Z", failedHead: null, attempts: 0, whenChecksPass: null, greenHead: null, seen: [], lastWake: "2026-12-21T14:12:00.000Z", problem: null,
});

export const SAMPLE_SCHEDULE: ScheduledThread = {
  id: "s1", enabled: true, provider: "claude", project: "C:\\code\\my-store",
  message: "Go through last night’s failed tests and suggest fixes",
  choice: { model: null, thoughtLevel: null, trust: "standard" }, time: "08:00", days: [1, 2, 3, 4, 5], inProject: null, byAgent: false, handled: "2026-12-22",
  lastRun: { at: "2026-12-22T07:00:04.000Z", thread: SAMPLE_META.id, problem: null }, nextAt: "2026-12-23T08:00", waiting: null,
};

let all: Automations = {
  schedules: [SAMPLE_SCHEDULE, {
    ...SAMPLE_SCHEDULE, id: "s2", provider: "codex", message: "Check for outdated dependencies", time: "16:30", days: [5],
    lastRun: { at: "2026-12-19T07:12:00.000Z", thread: null, problem: "The run on 2026-12-18 did not start. Harness was closed, or had no room for it that day." },
    nextAt: "2026-12-25T16:30",
  }, {
    ...SAMPLE_SCHEDULE, id: "s3", project: null, inProject: "p1", byAgent: true, time: "07:30", lastRun: null, nextAt: "2026-12-28T07:30",
    message: "Go through the open pull requests in every repository and tell me what needs me",
  }],
  watches: [watch(SAMPLE_META.id, 42)],
};
const listeners = new Set<() => void>();
const change = async (next: Partial<Automations>) => {
  all = { ...all, ...next };
  listeners.forEach((tell) => tell());
};

/** Keeps changes for as long as the page is open. */
export const sampleAutomations: Pick<Api, "automations" | "saveSchedule" | "enableSchedule" | "deleteSchedule" | "runSchedule" | "watchPull" | "unwatchPull" | "onAutomationsChanged"> = {
  automations: async () => all,
  saveSchedule: ({ id, ...draft }) => change({
    schedules: id
      ? all.schedules.map((row) => row.id === id ? { ...row, ...draft } : row)
      : [...all.schedules, { ...SAMPLE_SCHEDULE, ...draft, id: crypto.randomUUID(), lastRun: null }],
  }),
  enableSchedule: (id, enabled) => change({
    schedules: all.schedules.map((row) => row.id === id ? { ...row, enabled, nextAt: enabled ? SAMPLE_SCHEDULE.nextAt : null } : row),
  }),
  deleteSchedule: (id) => change({ schedules: all.schedules.filter((row) => row.id !== id) }),
  runSchedule: async () => undefined,
  watchPull: (id, number) => change({ watches: [...all.watches.filter((row) => row.number !== number), watch(id, number)] }),
  unwatchPull: (_, number) => change({ watches: all.watches.filter((row) => row.number !== number) }),
  onAutomationsChanged: (callback) => {
    listeners.add(callback);
    return () => void listeners.delete(callback);
  },
};
