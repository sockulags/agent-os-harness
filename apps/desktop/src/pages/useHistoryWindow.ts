import { flushSync } from "react-dom";
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { ThreadView } from "@/contracts/ThreadView";
import { missing } from "@/threadUpdates";
import { EarlierHistory } from "./earlierHistory";
import { read, write } from "./localDraft";

/** Which rows of the history are drawn: from `first` to the end, or up to `end` when the reader went far back. */
export function useHistoryWindow(view: ThreadView, viewport: RefObject<HTMLDivElement | null>) {
  const key = "harness.thread." + view.meta.id;
  const size = Math.max(1, view.historyPageSize);
  const length = view.items.length;
  // Start with half a page when we can measure and fill a short viewport before paint.
  const initial = length > size && typeof requestAnimationFrame !== "undefined" && typeof IntersectionObserver !== "undefined"
    ? Math.ceil(size / 2) : size;
  const [range, setRange] = useState<{ first: number; end: number | null }>(() => {
    const saved = Number(read(key + ".first"));
    if (read(key + ".top")) {
      const from = Number.isSafeInteger(saved) && saved > 0 ? saved : 0;
      const until = Number(read(key + ".end"));
      return { first: from, end: Number.isSafeInteger(until) && until > from ? until : null };
    }
    const seen = read(key + ".seen");
    const boundary = view.items.findIndex(item =>
      (item.type === "card" && item.answer === null) ||
      (seen && (item.type === "agent" || item.type === "render" || item.type === "card") && item.at > seen));
    return { first: Math.max(0, Math.min(length - initial, boundary < 0 ? length : boundary)), end: null };
  });
  const load = useContext(EarlierHistory);
  // The rows above this one are not loaded. They are drawn once they are here.
  const left = useMemo(() => missing(view.items), [view.items]);
  const end = range.end !== null && range.end < length ? range.end : null;
  const first = Math.max(left, Math.min(range.first, Math.max(0, (end ?? length) - initial)));
  const sentinel = useRef<HTMLButtonElement>(null);
  const endSentinel = useRef<HTMLButtonElement>(null);
  const distance = useRef<number | null>(null);
  // One page at a time: rows above and below at once would leave no fixed point to hold the scroll position by.
  const paging = useRef(false);
  const earlier = useCallback(() => {
    const box = viewport.current;
    if (!box || !first || paging.current) return;
    // Ask before the reader gets there. At the last loaded row this runs again when more has come.
    if (left && first - 2 * size < left) load(Math.max(0, left - 4 * size));
    if (first === left) return;
    paging.current = true;
    distance.current = box.scrollHeight - box.scrollTop;
    setRange({ first: Math.max(left, first - size), end });
  }, [first, left, load, end, size, viewport]);
  const later = useCallback(() => {
    if (end === null || paging.current) return;
    paging.current = true;
    setRange({ first, end: end + size });
  }, [first, end, size]);

  /** Draws the page around row `index`, if that row is not there yet. */
  const show = useCallback((index: number) => {
    if (index < 0 || index >= length || (index >= first && (end === null || index < end))) return;
    distance.current = null;
    const from = Math.max(0, Math.min(length - size, index - Math.floor(size / 2)));
    setRange({ first: from, end: from + size });
  }, [first, end, size, length]);
  const reach = useCallback((index: number) => flushSync(() => show(index)), [show]);
  /** Draws the end of the thread again. */
  const latest = useCallback(() => {
    if (end !== null) flushSync(() => setRange({ first: Math.max(0, length - initial), end: null }));
  }, [end, length, initial]);

  useLayoutEffect(() => {
    const box = viewport.current;
    paging.current = false;
    if (first !== range.first || end !== range.end) setRange({ first, end });
    write(key + ".first", first ? String(first) : "");
    write(key + ".end", end === null ? "" : String(end));
    if (box && distance.current !== null) {
      box.scrollTop = box.scrollHeight - distance.current;
      distance.current = null;
    }
    const more = [first ? sentinel.current : null, end === null ? null : endSentinel.current].filter(button => button !== null);
    if (!box || !more.length || typeof IntersectionObserver === "undefined") return;
    const fill = typeof requestAnimationFrame === "undefined" ? null : requestAnimationFrame(() => {
      if (box.clientHeight && box.scrollHeight <= box.clientHeight) flushSync(first ? earlier : later);
    });
    const observer = new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries) {
        if (isIntersecting && target === sentinel.current) earlier();
        else if (isIntersecting && target === endSentinel.current) later();
      }
      // Rows below arrive before the reader is there, so that scrolling down does not stop at each page.
    }, { root: box, rootMargin: "0px 0px 50% 0px" });
    for (const button of more) observer.observe(button);
    return () => {
      observer.disconnect();
      if (fill !== null) cancelAnimationFrame(fill);
    };
  }, [first, end, range, earlier, later, viewport, key]);
  return { first, end, earlier, later, sentinel, endSentinel, show, reach, latest };
}
