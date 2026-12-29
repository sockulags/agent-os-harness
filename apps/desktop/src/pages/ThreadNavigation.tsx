import { read, write } from "./localDraft";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { IconBookmark, IconBookmarkFilled, IconChevronDown, IconChevronUp, IconFold, IconX } from "@tabler/icons-react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ThreadItem } from "@/contracts/ThreadItem";
import { bookmarkId, type Filter, filters, itemText, matches, rowAfter, threadEntries } from "./threadSearch";
import { hasOpenQuestion } from "./work-status";
import { useWhole } from "./earlierHistory";

const draftEvent = "harness-draft-changed";
export function appendDraft(thread: string, text: string, prepend = false) {
  const key = "harness.thread." + thread + ".draft";
  const parts = prepend ? [text, read(key)] : [read(key), text];
  write(key, parts.filter(Boolean).join("\n\n"));
  window.dispatchEvent(new CustomEvent(draftEvent, { detail: key }));
}

export function useDraft(thread: string) {
  const key = `harness.thread.${thread}.draft`;
  const [draft, update] = useState(() => read(key));
  useLayoutEffect(() => {
    const refresh = (event: Event) => {
      if (event instanceof CustomEvent && event.detail === key) update(read(key));
    };
    update(read(key));
    window.addEventListener(draftEvent, refresh);
    return () => window.removeEventListener(draftEvent, refresh);
  }, [key]);
  const setDraft = useCallback((text: string) => {
    write(key, text);
    update(text);
  }, [key]);
  const restoreDraft = (text: string) => appendDraft(thread, text, true);
  return [draft, setDraft, restoreDraft] as const;
}

export const Bookmarks = createContext<{ ids: Set<string>; toggle(id: string): void } | null>(null);

export function MessageBookmark({ author, at, text }: { author: string; at: string; text: string }) {
  const bookmarks = useContext(Bookmarks);
  const id = useMemo(() => bookmarkId(author, at, text), [author, at, text]);
  if (!bookmarks) return null;
  const saved = bookmarks.ids.has(id);
  const label = saved ? "Remove bookmark" : "Bookmark message";
  return (
    <button type="button" className={buttonVariants({ variant: "ghost", size: "icon-xs" })} data-slot="button" aria-label={label} title={label} aria-pressed={saved}
      data-bookmarked={saved || undefined} onClick={() => bookmarks.toggle(id)}>
      {saved ? <IconBookmarkFilled className="text-teal-700 dark:text-teal-300" /> : <IconBookmark />}
    </button>
  );
}

export function useThreadNavigation(thread: string) {
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const key = `harness.thread.${thread}.bookmarks`;
  const [ids, setIds] = useState(() => new Set(read(key).split("\n").filter(Boolean)));
  const bookmarks = useMemo(() => ({
    ids,
    toggle(id: string) {
      const next = new Set(ids);
      if (!next.delete(id)) next.add(id);
      write(key, [...next].join("\n"));
      setIds(next);
    },
  }), [key, ids]);
  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('[role="dialog"], .studio')) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setOpen(true);
        input.current?.select();
      } else if (open && event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", keyDown, true);
    return () => window.removeEventListener("keydown", keyDown, true);
  }, [open]);
  return { open, input, bookmarks, setOpen };
}

type Navigation = ReturnType<typeof useThreadNavigation>;
type Props = {
  items: ThreadItem[];
  thread: string;
  content: RefObject<HTMLDivElement | null>;
  navigation: Navigation;
  /** The rows that are drawn, and ways to draw another one: `show` with the next commit, `reach` at once. */
  history: { first: number; end: number | null; show(row: number): void; reach(row: number): void };
  /** The last row is an error that the card under the history shows instead. */
  told: boolean;
  onNavigate(): void;
};

export function reveal(element: HTMLElement) {
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (node instanceof HTMLDetailsElement) node.open = true;
  }
  element.scrollIntoView?.({ block: "center" });
}

function Find({ navigation, items, content, history, told, onNavigate }: Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const [index, setIndex] = useState(0);
  // Kept while find is open: an update brings new objects only for the rows that changed.
  const [texts] = useState(() => new WeakMap<ThreadItem, string>());
  const needle = query.trim().toLowerCase();
  const searching = filter !== "All" || !!needle;
  // Counts and order are right only with every message here.
  const loading = useWhole(items, true);
  const { ids } = navigation.bookmarks;
  const entries = useMemo(() => searching && !loading ? threadEntries(told ? items.slice(0, -1) : items) : [], [items, told, searching, loading]);
  const hits = useMemo(() => entries.filter((entry) => {
    if (!matches(entry, filter, ids)) return false;
    if (!needle) return true;
    let text = texts.get(entry.item);
    if (text === undefined) texts.set(entry.item, text = itemText(entry.item));
    return text.includes(needle);
  }), [entries, texts, filter, needle, ids]);
  const count = hits.length;
  const current = count ? index % count : 0;
  const selected = hits[current];
  const goal = selected && JSON.stringify([filter, needle, selected.key]);
  // A hit scrolls into view once. After that the reader is free to scroll away from it.
  const revealed = useRef<string>(undefined);
  const { first, end, show } = history;
  useLayoutEffect(() => {
    const fresh = goal !== revealed.current;
    if (!selected) {
      revealed.current = undefined;
      return;
    }
    if (fresh) onNavigate();
    if (selected.row < first || (end !== null && selected.row >= end)) {
      if (fresh) show(selected.row);
      return;
    }
    const before = entries.find(({ row }) => row >= first)?.order ?? 0;
    const element = content.current?.querySelectorAll<HTMLElement>("[data-thread-entry]")[selected.order - before];
    if (!element) return;
    const detail = [...element.querySelectorAll<HTMLElement>("details")].find((item) =>
      needle ? item.textContent?.toLowerCase().includes(needle) : filter === "Code");
    const target = detail ?? element;
    target.dataset.threadMatch = "true";
    if (fresh) {
      revealed.current = goal;
      reveal(target);
    }
    return () => { delete target.dataset.threadMatch; };
  }, [selected, goal, entries, needle, filter, first, end, show, content, onNavigate]);

  const move = (offset: number) => {
    if (count) setIndex((current + offset + count) % count);
  };
  return (
    <div role="search" aria-label="Thread history" className="@container/history mx-auto w-full max-w-3xl shrink-0 px-4 py-2 text-xs">
      <div className="flex items-center gap-2">
        <Input ref={navigation.input} autoFocus aria-label="Search messages" placeholder="Find in thread" value={query} className="min-w-0 flex-1 rounded-lg border-border bg-background text-sm focus-visible:border-teal-600 focus-visible:ring-teal-600/15"
          onChange={(event) => { setQuery(event.target.value); setIndex(0); }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            move(event.shiftKey ? -1 : 1);
          }}
        />
        <select aria-label="Filter thread" title="Filter messages or show bookmarks" className="app-select h-8 rounded-lg @max-[30rem]/history:hidden border bg-background px-2 text-xs focus-visible:outline-teal-600" value={filter}
          onChange={(event) => { setFilter(event.target.value as Filter); setIndex(0); }}>
          {filters.map((name) => <option key={name} value={name}>{name === "All" ? "All types" : name}</option>)}
        </select>
        <div className="flex items-center gap-1 @max-[30rem]/history:gap-0">
          <span className="mr-auto px-1 whitespace-nowrap text-muted-foreground tabular-nums" aria-live="polite">
            {loading ? "Loading older messages…" : searching && (count ? `${current + 1} of ${count}` : "No matches")}
          </span>
          <Button variant="ghost" size="icon-sm" aria-label="Previous match" title="Previous match (Shift+Enter)" disabled={!count} onClick={() => move(-1)}><IconChevronUp /></Button>
          <Button variant="ghost" size="icon-sm" aria-label="Next match" title="Next match (Enter)" disabled={!count} onClick={() => move(1)}><IconChevronDown /></Button>
          <Button variant="ghost" size="icon-sm" aria-label="Collapse activity" title="Collapse activity" className="@max-[30rem]/history:hidden" onClick={() => {
            setQuery("");
            setFilter("All");
            content.current?.querySelectorAll("details[open]").forEach((detail) => detail.removeAttribute("open"));
          }}><IconFold /></Button>
          <Button variant="ghost" size="icon-sm" aria-label="Close search" title="Close search (Esc)" onClick={() => navigation.setOpen(false)}><IconX /></Button>
        </div>
      </div>
    </div>
  );
}

function updatesSince(items: ThreadItem[], since: string) {
  if (!since) return null;
  const updates = items.filter((item) =>
    (item.type === "card" || item.type === "agent" || item.type === "render") && item.at > since);
  // The thread opens at its end, where a single new reply already stands.
  if (updates.length < 2) return null;
  return {
    since,
    count: updates.length,
  };
}

export function ThreadNavigation(props: Props) {
  const key = `harness.thread.${props.thread}.seen`;
  const [updates, setUpdates] = useState(() => updatesSince(props.items, read(key)));
  const away = useRef(document.hidden);
  const latest = useMemo(() => props.items.reduce((time, item) =>
    "at" in item && item.at > time ? item.at : time, ""), [props.items]);
  useEffect(() => {
    if (!away.current && latest && read(key) !== latest) write(key, latest);
    const leave = () => { away.current = true; };
    const back = () => {
      if (!away.current || document.hidden) return;
      away.current = false;
      const since = read(key);
      if (!latest || since === latest) return;
      setUpdates((previous) => updatesSince(props.items, previous?.since ?? since));
      write(key, latest);
    };
    const visibility = () => document.hidden ? leave() : back();
    window.addEventListener("blur", leave);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("blur", leave);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [key, latest, props.items]);
  if (props.navigation.open) return <Find {...props} />;
  // The thread opens at a question that stands last, and this would lie over it.
  if (!updates || hasOpenQuestion(props.items.slice(-1))) return null;
  return (
    <div className="absolute top-2 left-1/2 z-10 flex -translate-x-1/2 items-center rounded-full border bg-popover p-0.5 text-xs shadow-md">
      <Button variant="ghost" size="xs" className="rounded-full" onClick={() => {
        props.history.reach(rowAfter(props.items, updates.since));
        const first = [...(props.content.current?.querySelectorAll<HTMLElement>("[data-thread-at]") ?? [])]
          .find((entry) => (entry.dataset.threadAt ?? "") > updates.since);
        if (first) { props.onNavigate(); reveal(first); }
        setUpdates(null);
      }}>
        {updates.count} new since your last visit
      </Button>
      <Button variant="ghost" size="icon-xs" className="rounded-full text-muted-foreground" aria-label="Dismiss updates" onClick={() => setUpdates(null)}><IconX /></Button>
    </div>
  );
}

export function useHistoryActions(items: ThreadItem[]) {
  return useMemo(() => ({
    lastSent: [...items].reverse().find((item): item is Extract<ThreadItem, { type: "user" }> => item.type === "user"),
    hasTurn: items.some(item => item.type === "turn"),
  }), [items]);
}
