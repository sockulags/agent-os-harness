import type { HistorySlice } from "./contracts/HistorySlice";
import type { ThreadItem } from "./contracts/ThreadItem";
import type { ThreadUpdate } from "./contracts/ThreadUpdate";
import type { ThreadView } from "./contracts/ThreadView";

function merge(before: ThreadItem[] | undefined, changes: ThreadItem[], { prefix, suffix }: HistorySlice) {
  if (prefix === 0 && suffix === 0) return changes;
  if (!before || prefix + suffix > before.length || !Number.isSafeInteger(prefix) ||
      !Number.isSafeInteger(suffix) || prefix < 0 || suffix < 0) return null;
  if (prefix === before.length && !changes.length) return before;
  return before.slice(0, prefix).concat(changes, before.slice(before.length - suffix));
}

type Snapshot = { revision: number; view: ThreadView };

function apply(id: string, previous: Snapshot | undefined, update: ThreadUpdate): Snapshot | null {
  const { base, view, revision } = update;
  if (id !== view.meta.id || view.workers.length !== update.workers.length) return null;
  if (base !== null && (previous?.revision !== base || previous.view.meta.id !== id)) return null;
  const old = base === null ? undefined : previous?.view;
  const items = merge(old?.items, view.items, update.main);
  if (!items) return null;
  const workers: ThreadView["workers"] = [];
  for (const [i, row] of view.workers.entries()) {
    const prior = old?.workers[i];
    const transcript = merge(prior?.id === row.id ? prior.items : undefined, row.items, update.workers[i]!);
    if (!transcript) return null;
    workers.push({ ...row, items: transcript });
  }
  return { revision, view: { ...view, items, workers } };
}

// Capture the base per request. A late read can never patch the selected conversation.
export function threadReader(load: (id: string, previous: number | null) => Promise<ThreadUpdate>) {
  let latest: Snapshot | undefined;
  let generation = 0;
  return async (id: string) => {
    const token = ++generation;
    const previous = latest?.view.meta.id === id ? latest : undefined;
    const response = await load(id, previous?.revision ?? null);
    let next = apply(id, previous, response);
    if (!next && previous) next = apply(id, undefined, await load(id, null));
    if (!next) throw new Error("Cannot reconstruct the requested thread.");
    if (token === generation) latest = next;
    return next.view;
  };
}
