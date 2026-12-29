import { blank, identifier, parseContent, type Content, type Draft, type Kind } from "./model";

const prefix = "squad.studio.v1.";

// Each draft has its own key. Failed writes stay available for export until the window closes.
export class Library {
  private drafts = new Map<string, Draft>();
  private lastUpdate = 0;
  private listeners = new Set<() => void>();
  readonly unsaved = new Set<string>();

  constructor() {
    try {
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(prefix)) continue;
        try {
          const value = JSON.parse(localStorage.getItem(key) ?? "");
          const content = parseContent(value.content);
          if (!content || typeof value.id !== "string" || key !== prefix + value.id || !Number.isFinite(value.updated)) continue;
          this.lastUpdate = Math.max(this.lastUpdate, value.updated);
          const proposal = parseContent(value.proposal);
          const pending = value.pending;
          this.drafts.set(value.id, {
            id: value.id, updated: value.updated, content,
            proposal: proposal?.kind === content.kind ? proposal : undefined,
            pending: typeof pending?.token === "string" && typeof pending.thread === "string" ? pending : undefined,
          });
        } catch { /* Leave an unreadable draft untouched. */ }
      }
    } catch { /* Storage unavailable. The first write will show a warning. */ }
  }

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };

  get(id: string) { return this.drafts.get(id); }

  list(kind: Kind) {
    return [...this.drafts.values()].filter(d => d.content.kind === kind).sort((a, b) => b.updated - a.updated);
  }

  create(content: Content) {
    const id = identifier();
    this.save({ id, content, updated: this.timestamp() });
    return id;
  }

  recent(kind: Kind) {
    return this.list(kind)[0]?.id ?? this.create(blank(kind));
  }

  patch(id: string, changes: Partial<Pick<Draft, "content" | "proposal" | "pending">>) {
    const draft = this.get(id);
    if (draft) this.save({ ...draft, ...changes, updated: this.timestamp() });
  }

  private timestamp() {
    // Creating a backup and accepting its replacement can happen in the same millisecond.
    this.lastUpdate = Math.max(Date.now(), this.lastUpdate + 1);
    return this.lastUpdate;
  }

  private save(draft: Draft) {
    this.drafts.set(draft.id, draft);
    try {
      localStorage.setItem(prefix + draft.id, JSON.stringify(draft));
      this.unsaved.delete(draft.id);
    } catch {
      this.unsaved.add(draft.id);
    }
    this.listeners.forEach(notify => notify());
  }

  remove(id: string) {
    try {
      localStorage.removeItem(prefix + id);
    } catch {
      if (!this.unsaved.has(id)) return false;
    }
    this.unsaved.delete(id);
    this.drafts.delete(id);
    this.listeners.forEach(notify => notify());
    return true;
  }
}
