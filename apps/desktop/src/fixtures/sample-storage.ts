import type { Api } from "@/api";
import type { ThreadCopy } from "@/contracts/ThreadCopy";
import { SAMPLE_ROWS } from "./sample-sidebar";

const home = "C:\\Users\\you\\.harness";
const copy = (index: number, state: ThreadCopy["state"], bytes: number, reclaimable: number): ThreadCopy => {
  const meta = state === "unknown" || state === "leftover" ? null : SAMPLE_ROWS[index]?.meta;
  return { path: `${home}\\thread-worktrees\\thread-18f0a073c0fc0${index}`, thread: meta?.id ?? null, title: meta?.title ?? null, state, bytes, reclaimable };
};

let copies = [
  copy(0, "removable", 9_250_000_000, 9_250_000_000),
  copy(1, "changed", 7_150_000_000, 7_060_000_000),
  copy(2, "inUse", 2_300_000_000, 0),
  copy(3, "leftover", 640_000_000, 640_000_000),
  copy(4, "unknown", 81_000_000, 0),
];
let unusedAdapters = 84_000_000;

/** Storage in the browser preview. Freed space stays freed until the page reloads. */
export const sampleStorage: Pick<Api, "storage" | "freeSpace" | "removeCopy" | "copyChanges"> = {
  storage: async () => ({
    folder: home, unusedAdapters, copies,
    areas: [{ name: "threads", bytes: 41_200_000 }, { name: "media", bytes: 512_000_000 }, { name: "adapters", bytes: 217_000_000 + unusedAdapters }],
    archived: SAMPLE_ROWS.slice(-2).map(({ meta }, index) => ({ id: meta.id, title: meta.title, project: meta.project,
      createdAt: meta.createdAt, bytes: 1_240_000, folderMissing: index === 1 })),
  }),
  freeSpace: async () => {
    copies = copies.filter(({ state }) => state !== "removable" && state !== "leftover")
      .map((kept) => ({ ...kept, bytes: kept.bytes - kept.reclaimable, reclaimable: 0 }));
    unusedAdapters = 0;
  },
  removeCopy: async (path) => { copies = copies.filter((kept) => kept.path !== path); },
  copyChanges: async () => ({ files: [" M src/forms/address.ts", "?? notes.md"], commits: ["4f1c2ab Keep leading zeros in postcodes"], notes: [] }),
};
