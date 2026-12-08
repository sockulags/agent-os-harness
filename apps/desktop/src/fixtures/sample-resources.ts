import type { Resources } from "../contracts/Resources";

/** Recorded samples: Harness, a main agent and two workers of one thread. */
export const SAMPLE_RESOURCES: Resources = {
  sampleSeconds: 2,
  rows: [
    { kind: "harness", pid: 4120, provider: null, thread: null, threadTitle: null, worker: null, role: null, memoryBytes: 61_865_984, cpuPercent: 1.2 },
    {
      kind: "mainAgent",
      pid: 5230,
      provider: "claude",
      thread: "t-20261208-0001",
      threadTitle: "Why does the address form lose the postcode?",
      worker: null,
      role: null,
      memoryBytes: 214_958_080,
      cpuPercent: 12.4,
    },
    {
      kind: "worker",
      pid: 5388,
      provider: "codex",
      thread: "t-20261208-0001",
      threadTitle: "Why does the address form lose the postcode?",
      worker: "w1",
      role: "builder",
      memoryBytes: 98_566_144,
      cpuPercent: 37.9,
    },
    {
      kind: "worker",
      pid: 5402,
      provider: "claude",
      thread: "t-20261208-0001",
      threadTitle: "Why does the address form lose the postcode?",
      worker: "w2",
      role: "reviewer",
      memoryBytes: 187_695_104,
      cpuPercent: null,
    },
  ],
};
