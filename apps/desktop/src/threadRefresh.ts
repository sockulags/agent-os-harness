import type { ThreadView } from "./contracts/ThreadView";
import type { ThreadRow } from "./contracts/ThreadRow";

export function reuseRows(previous: ThreadRow[], next: ThreadRow[]): ThreadRow[] {
  const known = new Map(previous.map(row => [row.meta.id, row]));
  const rows = next.map(row => {
    const old = known.get(row.meta.id);
    return old && same(old, row) ? old : row;
  });
  return rows.length === previous.length && rows.every((row, i) => row === previous[i]) ? previous : rows;
}

// Ledger notifications invalidate a snapshot. While reading it, only one follow-up is needed.
export function refreshQueue<T>(read: () => Promise<T>, apply: (data: T) => void, fail: (error: unknown) => void) {
  let generation = 0;
  let running = false;
  let dirty = false;
  async function drain(token: number) {
    running = true;
    do {
      dirty = false;
      try {
        const data = await read();
        if (token !== generation) return;
        // Publish in order even when notifications arrive faster than reads finish.
        apply(data);
      } catch (error) {
        if (token !== generation) return;
        if (!dirty) fail(error);
      }
    } while (dirty);
    running = false;
  }
  function refresh() {
    if (running) dirty = true;
    else void drain(generation);
  }
  refresh.cancel = () => {
    generation++;
    running = dirty = false;
  };
  return refresh;
}

// IPC returns fresh objects even for unchanged rows. Compare only JSON contract values.
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key =>
    Object.hasOwn(b, key) && same(left[key], right[key]));
}

export function reuseHistory(previous: ThreadView | null, next: ThreadView): ThreadView {
  if (!previous || previous.meta.id !== next.meta.id || previous === next) return next;
  let unchanged = previous.items.length === next.items.length;
  const items = next.items.map((row, index) => {
    const known = previous.items[index];
    if (known && same(known, row)) return known;
    unchanged = false;
    return row;
  });
  return { ...next, items: unchanged ? previous.items : items };
}
