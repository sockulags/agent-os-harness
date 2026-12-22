import { flushSync } from "react-dom";
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { ThreadView } from "@/contracts/ThreadView";
import { read, write } from "./localDraft";

export function useHistoryWindow(view: ThreadView, searching: boolean, viewport: RefObject<HTMLDivElement | null>) {
  const key = "harness.thread." + view.meta.id;
  const size = Math.max(1, view.historyPageSize);
  // Start with half a page when we can measure and fill a short viewport before paint.
  const initial = view.items.length > size && typeof requestAnimationFrame !== "undefined" && typeof IntersectionObserver !== "undefined"
    ? Math.ceil(size / 2) : size;
  const [offset, setOffset] = useState(() => {
    const saved = Number(read(key + ".first"));
    if (read(key + ".top")) return Number.isSafeInteger(saved) && saved > 0 ? saved : 0;
    const seen = read(key + ".seen");
    const boundary = view.items.findIndex(item =>
      (item.type === "card" && item.answer === null) ||
      (seen && (item.type === "agent" || item.type === "render" || item.type === "card") && item.at > seen));
    return Math.max(0, Math.min(view.items.length - initial, boundary < 0 ? view.items.length : boundary));
  });
  const first = searching ? 0 : Math.min(offset, Math.max(0, view.items.length - initial));
  const sentinel = useRef<HTMLButtonElement>(null);
  const distance = useRef<number | null>(null);
  const earlier = useCallback(() => {
    const box = viewport.current;
    if (!box || !first) return;
    distance.current = box.scrollHeight - box.scrollTop;
    setOffset(Math.max(0, first - size));
  }, [first, size, viewport]);

  /** Draws row `index` now, if it is not there yet. */
  const reach = useCallback((index: number) => {
    if (index >= 0 && index < first) flushSync(() => setOffset(index));
  }, [first]);

  useLayoutEffect(() => {
    const box = viewport.current;
    if (first < offset) setOffset(first);
    write(key + ".first", first ? String(first) : "");
    if (box && distance.current !== null) {
      box.scrollTop = box.scrollHeight - distance.current;
      distance.current = null;
    }
    if (!first || !box || !sentinel.current || typeof IntersectionObserver === "undefined") return;
    const fill = typeof requestAnimationFrame === "undefined" ? null : requestAnimationFrame(() => {
      if (box.clientHeight && box.scrollHeight <= box.clientHeight && sentinel.current) {
        flushSync(earlier);
      }
    });
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting && entry.target === sentinel.current) earlier();
    }, { root: box });
    observer.observe(sentinel.current);
    return () => {
      observer.disconnect();
      if (fill !== null) cancelAnimationFrame(fill);
    };
  }, [first, offset, earlier, viewport, key]);
  return { first, earlier, sentinel, reach };
}
