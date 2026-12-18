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
