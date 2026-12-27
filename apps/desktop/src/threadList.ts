import type { ListUpdate } from "./contracts/ListUpdate";
import type { ListVersion } from "./contracts/ListVersion";
import type { ThreadList } from "./contracts/ThreadList";
import type { ThreadRow } from "./contracts/ThreadRow";

const NONE: ListVersion = { list: "", revision: 0 };
type Held = { version: ListVersion; rows: ThreadRow[] };

/** The finished list, or null when the update does not fit the list it is laid on. */
function merge(held: Held | undefined, update: ListUpdate): ThreadRow[] | null {
  const { base, total, places } = update;
  if (base === null) return update.rows.length === total ? update.rows : null;
  if (!held || held.version.list !== update.version.list || held.version.revision !== base ||
      places.length !== update.rows.length) return null;
  if (!places.length && !update.removed.length) return held.rows.length === total ? held.rows : null;
  const moved = new Set(update.removed);
  for (const row of update.rows) moved.add(row.meta.id);
  const kept = held.rows.filter(row => !moved.has(row.meta.id));
  if (kept.length + places.length !== total) return null;
  const rows: ThreadRow[] = [];
  let sent = 0;
  let old = 0;
  while (rows.length < total) {
    const row = places[sent] === rows.length ? update.rows[sent++] : kept[old++];
    if (!row) return null;
    rows.push(row);
  }
  return rows;
}

/** Reads the thread list and asks only for what changed since the list it last got.
 * The server decides which rows, in which order. Without named threads it reads all of it again. */
export function listReader(load: (changed: string[] | null, base: ListVersion) => Promise<ThreadList>) {
  let latest: Held | undefined;
  let generation = 0;
  return async (changed?: string[]): Promise<ThreadRow[]> => {
    const token = ++generation;
    const held = changed?.length ? latest : undefined;
    let answer = await load(changed ?? null, held?.version ?? NONE);
    let rows = Array.isArray(answer) ? answer : merge(held, answer);
    if (!rows && held) {
      answer = await load(null, NONE);
      rows = Array.isArray(answer) ? answer : merge(undefined, answer);
    }
    if (!rows) throw new Error("Cannot put the thread list together.");
    // Before this protocol the app answered with plain rows, which later changes cannot build on.
    if (token === generation) latest = Array.isArray(answer) ? undefined : { version: answer.version, rows };
    return rows;
  };
}
