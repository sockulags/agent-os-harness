import { useMemo, useSyncExternalStore } from "react";

import type { ThreadRow } from "@/contracts/ThreadRow";

/** The questions that the user has put off, by thread and card. They wait as before when Harness starts again. */
let put: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const keyOf = (thread: string, card: string) => `${thread} ${card}`;
const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => { listeners.delete(tell); };
};

export function putOff(thread: string, card: string, later: boolean) {
  const key = keyOf(thread, card);
  if (put.has(key) === later) return;
  const next = new Set(put);
  next[later ? "add" : "delete"](key);
  put = next;
  for (const tell of listeners) tell();
}

/** Whether a question is put off. */
export function usePutOff(): (thread: string, card: string) => boolean {
  const now = useSyncExternalStore(subscribe, () => put);
  return useMemo(() => (thread, card) => now.has(keyOf(thread, card)), [now]);
}

/** A thread that only has questions the user has put off. It asks for nothing now. */
export const isLater = (row: ThreadRow & { later?: boolean }) => row.later === true;

/** The questions that wait now. */
export const openDecisions = (row: ThreadRow) => (row.decisions ?? []).filter(({ id }) => !put.has(keyOf(row.meta.id, id)));

/** The threads, with those marked whose questions are all put off. */
export function useLater(rows: ThreadRow[]): ThreadRow[] {
  const now = usePutOff();
  return useMemo(() => {
    let changed = false;
    const marked = rows.map((row) => {
      if (row.status !== "waiting" || !row.decisions?.some(({ id }) => now(row.meta.id, id))) return row;
      changed = true;
      return { ...row, later: row.decisions.every(({ id }) => now(row.meta.id, id)) };
    });
    return changed ? marked : rows;
  }, [rows, now]);
}
