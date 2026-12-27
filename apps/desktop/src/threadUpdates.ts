import type { HistoryNeed } from "./contracts/HistoryNeed";
import type { HistorySlice } from "./contracts/HistorySlice";
import type { HistoryWindow } from "./contracts/HistoryWindow";
import type { ThreadItem } from "./contracts/ThreadItem";
import type { ThreadUpdate } from "./contracts/ThreadUpdate";
import type { ThreadView } from "./contracts/ThreadView";

/** Stands where an item has not been loaded, so every other item keeps its place in the list. */
export const EARLIER = { type: "earlier" } as unknown as ThreadItem;

/** Every item from this row on is loaded. */
export const missing = (items: ThreadItem[]) => items.lastIndexOf(EARLIER) + 1;

function merge(before: ThreadItem[] = [], changes: ThreadItem[], { prefix, suffix }: HistorySlice, omitted: number) {
  if (prefix === 0 && suffix === 0 && !omitted) return changes;
  if (![prefix, suffix, omitted].every(count => Number.isSafeInteger(count) && count >= 0) || prefix + suffix > before.length) return null;
  if (prefix === before.length && !changes.length && !omitted) return before;
  return before.slice(0, prefix).concat(Array<ThreadItem>(omitted).fill(EARLIER), changes, before.slice(before.length - suffix));
}

type Snapshot = { revision: number; view: ThreadView };

function apply(id: string, previous: Snapshot | undefined, update: ThreadUpdate): Snapshot | null {
  const { base, view, revision, part } = update;
  if (id !== view.meta.id || view.workers.length !== update.workers.length) return null;
  if (base !== null && (previous?.revision !== base || previous.view.meta.id !== id)) return null;
  const old = base === null ? undefined : previous?.view;
  const items = merge(old?.items, view.items, update.main, part?.omitted[0] ?? 0);
  if (!items) return null;
  const next = { ...view, items };
  next.workers = [];
  for (const [i, row] of view.workers.entries()) {
    const prior = old?.workers[i];
    const transcript = merge(prior?.id === row.id ? prior.items : undefined, row.items, update.workers[i]!, part?.omitted[i + 1] ?? 0);
    if (!transcript) return null;
    next.workers.push({ ...row, items: transcript });
  }
  for (const { worker, start, items: older } of part?.older ?? []) {
    const target = worker === null ? next : next.workers.find(row => row.id === worker);
    if (!target || start + older.length > target.items.length) return null;
    target.items = target.items.slice(0, start).concat(older, target.items.slice(start + older.length));
  }
  return { revision, view: next };
}

/** Where a thread opens: at the first item after `since`, or further back at row `held`. */
export type Opening = { since: string | null; held: number | null };

// Portions of older items follow the connection, so a slow one still gets news between them.
const PORTION = { least: 64 << 10, first: 128 << 10, most: 64 << 20, quick: 3_000, slow: 6_000 };

// Capture the base per request. A late read can never patch the selected conversation.
export function threadReader(load: (id: string, previous: number | null, history: HistoryWindow) => Promise<ThreadUpdate>) {
  let latest: Snapshot | undefined;
  let generation = 0;
  let running = false;
  let bytes = PORTION.first;
  /** The rows the page asked for, by worker; null is the main transcript. */
  let wanted = { id: "", from: new Map<string | null, number>() };

  function needs(view: ThreadView | undefined, held: number | null): HistoryNeed[] {
    const need = (worker: string | null, left: number) => ({ worker, held: left, from: Math.min(left, wanted.from.get(worker) ?? left) });
    if (!view) return held === null ? [] : [need(null, held)];
    return [need(null, missing(view.items)), ...view.workers.filter(row => wanted.from.has(row.id)).map(row => need(row.id, missing(row.items)))];
  }

  async function read(id: string, opening: Opening = { since: null, held: null }) {
    const token = ++generation;
    const previous = latest?.view.meta.id === id ? latest : undefined;
    if (wanted.id !== id) wanted = { id, from: new Map() };
    const history: HistoryWindow = { since: previous ? null : opening.since, bytes, needs: needs(previous?.view, opening.held) };
    const sent = performance.now();
    running = true;
    try {
      const response = await load(id, previous?.revision ?? null, history);
      const took = performance.now() - sent;
      let next = apply(id, previous, response);
      if (!next && previous) next = apply(id, undefined, await load(id, null, history));
      if (!next) throw new Error("Cannot reconstruct the requested thread.");
      const { items, workers } = next.view;
      const cut = history.needs.some(({ worker, held, from }) => from < held &&
        missing(worker === null ? items : workers.find(row => row.id === worker)?.items ?? []) > from);
      // Only a portion that was cut short says how long this many bytes take.
      if (cut) {
        if (took < PORTION.quick) bytes = Math.min(PORTION.most, bytes * 4);
        else if (took > PORTION.slow) bytes = Math.max(PORTION.least, bytes / 2);
      }
      if (token === generation) latest = next;
      return next.view;
    } finally {
      if (token === generation) running = false;
    }
  }

  /** Asks the coming reads for the items from this row on. False when a read on its way brings them. */
  function want(id: string, from: number, worker: string | null = null) {
    if (wanted.id !== id) return false;
    const known = wanted.from.get(worker) ?? Infinity;
    wanted.from.set(worker, Math.min(known, from));
    return !running || from < known;
  }
  return Object.assign(read, { want });
}
