import type { ModelOption } from "./contracts/ModelOption";
import type { ThreadMeta } from "./contracts/ThreadMeta";

// A fast Enter can arrive before a model switch has finished closing the old
// session. Sequence the calls per thread and keep the draft if selection fails.
export function threadSelection() {
  const changes = new Map<string, Promise<void>>();
  function after(id: string, operation: () => Promise<void>) {
    const pending = changes.get(id);
    return pending ? pending.then(operation) : operation();
  }
  function select(id: string, operation: () => Promise<void>) {
    const pending = after(id, operation);
    changes.set(id, pending);
    return pending.finally(() => {
      if (changes.get(id) === pending) changes.delete(id);
    });
  }
  return { select, after };
}

// A resumed provider can move the named default to a concrete model id.
// Use the session's label for that row and remove the outdated alias.
export function liveModels(meta: ThreadMeta, options: ModelOption[]) {
  const name = meta.confirmedModelName;
  if (!name || !meta.model) return options;
  const current = { id: meta.model, name };
  const rows = options.filter(row => row.id !== "default" || row.id === current.id || row.name !== name);
  return rows.some(row => row.id === current.id)
    ? rows.map(row => row.id === current.id ? current : row)
    : [current, ...rows];
}
