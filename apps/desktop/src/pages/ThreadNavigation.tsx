import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { IconBookmark, IconBookmarkFilled, IconChevronDown, IconChevronUp, IconFold, IconSearch, IconX } from "@tabler/icons-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ThreadItem } from "@/contracts/ThreadItem";

// Keep editing possible if the WebView denies persistence or runs out of space.
const memory = new Map<string, string>();
function read(key: string) {
  if (memory.has(key)) return memory.get(key) ?? "";
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function write(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
    memory.delete(key);
  } catch {
    memory.set(key, value);
  }
}

export function useDraft(thread: string) {
  const key = `harness.thread.${thread}.draft`;
  const [draft, update] = useState(() => read(key));
  const setDraft = (text: string) => {
    write(key, text);
    update(text);
  };
  const restoreDraft = (text: string) => setDraft([text, read(key)].filter(Boolean).join("\n\n"));
  return [draft, setDraft, restoreDraft] as const;
}

export const Bookmarks = createContext<{ ids: Set<string>; toggle(id: string): void } | null>(null);

export function MessageBookmark({ author, at, text }: { author: string; at: string; text: string }) {
  const bookmarks = useContext(Bookmarks);
  // Two ledger entries can share a millisecond. Their visible row numbers change when a turn folds.
  const id = useMemo(() => {
    let hash = 0;
    for (let index = 0; index < text.length; index++) hash = (Math.imul(31, hash) + text.charCodeAt(index)) | 0;
    return `${author}:${at}:${hash}`;
  }, [author, at, text]);
  if (!bookmarks) return null;
  const saved = bookmarks.ids.has(id);
  const label = saved ? "Remove bookmark" : "Bookmark message";
  return (
    <Button variant="ghost" size="icon-xs" aria-label={label} title={label} aria-pressed={saved}
      data-bookmarked={saved || undefined} onClick={() => bookmarks.toggle(id)}>
      {saved ? <IconBookmarkFilled className="text-primary" /> : <IconBookmark />}
    </Button>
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
      if (event.defaultPrevented || document.querySelector('[role="dialog"]')) return;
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
  const button = (
    <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Find in thread" aria-expanded={open}
      aria-keyshortcuts="Control+f" title="Find in thread (Ctrl+F)" onClick={() => setOpen(!open)}>
      <IconSearch />
    </Button>
  );
  return { button, open, input, bookmarks, setOpen };
}

type Navigation = ReturnType<typeof useThreadNavigation>;
type Props = {
  items: ThreadItem[];
  thread: string;
  content: RefObject<HTMLDivElement | null>;
  navigation: Navigation;
  onNavigate(): void;
};

function reveal(element: HTMLElement) {
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (node instanceof HTMLDetailsElement) node.open = true;
  }
  element.scrollIntoView?.({ block: "center" });
}

const filters = ["All", "Decisions", "Code", "Questions", "Results", "Bookmarks"] as const;
type Filter = (typeof filters)[number];

function matches(entry: HTMLElement, filter: Filter) {
  switch (filter) {
    case "All": return true;
    case "Bookmarks": return !!entry.querySelector("[data-bookmarked]");
    case "Code": return !!entry.querySelector("[data-kind=code], [data-kind=diffs]");
    case "Decisions": return entry.matches('[data-thread-entry="decision"], [data-thread-entry="answered"]');
    case "Questions": return entry.matches('[data-thread-entry="question"], [data-thread-entry="answered"]');
    case "Results": return entry.matches('[data-thread-entry="result"]');
  }
}

function Find({ navigation, items, content, onNavigate }: Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const [index, setIndex] = useState(0);
  const [hits, setHits] = useState<{ entries: HTMLElement[]; needle: string; filter: Filter }>({ entries: [], needle: "", filter: "All" });
  const needle = query.trim().toLowerCase();
  const searching = filter !== "All" || !!needle;
  useLayoutEffect(() => {
    const all = searching && content.current?.querySelectorAll<HTMLElement>("[data-thread-entry]");
    const entries = all ? [...all].filter((entry) =>
      matches(entry, filter) && (!needle || entry.textContent?.toLowerCase().includes(needle))) : [];
    setHits({ entries, needle, filter });
  }, [items, content, filter, needle, searching, navigation.bookmarks]);
  const count = hits.entries.length;
  const current = count ? index % count : 0;
  const selected = hits.entries[current];
  useLayoutEffect(() => {
    if (!selected) return;
    onNavigate();
    const detail = [...selected.querySelectorAll<HTMLElement>("details")].find((item) =>
      hits.needle ? item.textContent?.toLowerCase().includes(hits.needle) : hits.filter === "Code");
    const target = detail ?? selected;
    target.dataset.threadMatch = "true";
    reveal(target);
    return () => { delete target.dataset.threadMatch; };
  }, [selected, hits.needle, hits.filter, onNavigate]);

  const move = (offset: number) => {
    if (count) setIndex((current + offset + count) % count);
  };
  return (
    <div role="search" aria-label="Thread history" className="mx-auto flex w-full max-w-3xl shrink-0 flex-wrap items-center gap-1 px-4 py-2 text-xs">
      <Input ref={navigation.input} autoFocus aria-label="Search messages" placeholder="Find in thread" value={query} className="h-7 min-w-24 flex-1"
        onChange={(event) => { setQuery(event.target.value); setIndex(0); }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          move(event.shiftKey ? -1 : 1);
        }}
      />
      <select aria-label="Filter thread" className="h-7 rounded-lg bg-background px-1 text-xs" value={filter}
        onChange={(event) => { setFilter(event.target.value as Filter); setIndex(0); }}>
        {filters.map((name) => <option key={name}>{name}</option>)}
      </select>
      <span className="px-1 text-muted-foreground tabular-nums" aria-live="polite">
        {searching && (count ? `${current + 1} of ${count}` : "No matches")}
      </span>
      <Button variant="ghost" size="icon-xs" aria-label="Previous match" title="Previous match (Shift+Enter)" disabled={!count} onClick={() => move(-1)}><IconChevronUp /></Button>
      <Button variant="ghost" size="icon-xs" aria-label="Next match" title="Next match (Enter)" disabled={!count} onClick={() => move(1)}><IconChevronDown /></Button>
      <Button variant="ghost" size="icon-xs" aria-label="Collapse activity" title="Collapse activity" onClick={() => {
        setQuery("");
        setFilter("All");
        content.current?.querySelectorAll("details[open]").forEach((detail) => detail.removeAttribute("open"));
      }}><IconFold /></Button>
      <Button variant="ghost" size="icon-xs" aria-label="Close search" onClick={() => navigation.setOpen(false)}><IconX /></Button>
    </div>
  );
}

function updatesSince(items: ThreadItem[], since: string) {
  if (!since) return null;
  const updates = items.filter((item) =>
    (item.type === "card" || item.type === "agent" || item.type === "render") && item.at > since);
  if (!updates.length) return null;
  return {
    since,
    count: updates.length,
    waiting: updates.filter((item) => item.type === "card" && item.answer === null).length,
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
  if (!updates) return null;
  return (
    <div className="flex items-center justify-center gap-1 py-1 text-xs">
      <Button variant="secondary" size="xs" onClick={() => {
        const first = [...(props.content.current?.querySelectorAll<HTMLElement>("[data-thread-at]") ?? [])]
          .find((entry) => (entry.dataset.threadAt ?? "") > updates.since);
        if (first) { props.onNavigate(); reveal(first); }
        setUpdates(null);
      }}>
        {updates.count} new {updates.count === 1 ? "update" : "updates"} since your last visit
        {updates.waiting > 0 && ` · ${updates.waiting} waiting`}
      </Button>
      <Button variant="ghost" size="icon-xs" aria-label="Dismiss updates" onClick={() => setUpdates(null)}><IconX /></Button>
    </div>
  );
}
