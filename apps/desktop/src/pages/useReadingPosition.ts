import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { read, write } from "./localDraft";

/** The end of the thread. An open question that would be cut off at the top shows from its first line. */
function showEnd(items: HTMLElement) {
  items.scrollTop = items.scrollHeight;
  const box = items.getBoundingClientRect();
  // The first of several, or its end would stand there without what it asks.
  const card = [...items.querySelectorAll<HTMLElement>("[data-card]")].map((card) => card.getBoundingClientRect()).find(({ bottom }) => bottom > box.top);
  const over = card ? box.top + 12 - card.top : 0;
  if (over > 0) items.scrollTop -= over;
}

/** Where they stand beside the thread without taking room from it, the details are open until the user closes them. */
const openDetails = (chosen: string) => chosen ? chosen === "1" : window.innerWidth >= 1400;

export function useReadingPosition(thread: string, count: number, draft: string) {
  const key = "harness.thread." + thread;
  const itemsRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [details, showDetails] = useState(() => openDetails(read(key + ".details") || read("harness.details")));
  // Opened or closed by hand it stays so, here and in the threads to come.
  const setDetails = useCallback((open: boolean) => {
    showDetails(open);
    write(key + ".details", open ? "1" : "0");
    write("harness.details", open ? "1" : "0");
  }, [key]);
  const [showJump, setShowJump] = useState(false);
  const atBottom = useRef(true);
  const lastTop = useRef(0);
  // Scroll events come many times per frame; the saved position needs one write per frame.
  const saving = useRef<{ frame: number; save(): void } | null>(null);
  const readHistory = useCallback(() => { atBottom.current = false; }, []);
  const toBottom = useCallback(() => {
    saving.current = null;
    const items = itemsRef.current;
    if (items) items.scrollTop = items.scrollHeight;
    atBottom.current = true;
    setShowJump(false);
    write(key + ".top", "");
  }, [key]);
  useLayoutEffect(() => {
    const items = itemsRef.current;
    const saved = read(key + ".top");
    if (items && saved && Number.isFinite(Number(saved))) {
      atBottom.current = false;
      items.scrollTop = Number(saved);
      setShowJump(true);
    }
    const input = composerRef.current;
    const [start, end] = read(key + ".selection").split(",").map(Number);
    if (input && start !== undefined && end !== undefined && start >= 0 && end <= input.value.length) {
      input.setSelectionRange(start, end);
    }
    if (!items || !saved || !document.fonts) return;
    let active = true;
    const cancel = () => { active = false; };
    const gestures = ["wheel", "pointerdown", "touchstart", "keydown"];
    for (const gesture of gestures) items.addEventListener(gesture, cancel);
    void document.fonts.ready.then(() => {
      if (active && !atBottom.current && Number.isFinite(Number(saved))) items.scrollTop = Number(saved);
    });
    return () => {
      active = false;
      for (const gesture of gestures) items.removeEventListener(gesture, cancel);
    };
  }, [key]);
  useEffect(() => {
    if (!draft) write(key + ".selection", "");
  }, [key, draft]);
  useLayoutEffect(() => {
    if (typeof ResizeObserver === "undefined" && atBottom.current) toBottom();
  }, [count, toBottom]);
  // Observe before the first paint so opening a thread does not force a second layout.
  useLayoutEffect(() => {
    const items = itemsRef.current;
    const content = contentRef.current;
    if (!items || !content || typeof ResizeObserver === "undefined") return;
    let height = items.clientHeight;
    const observer = new ResizeObserver(() => {
      const taken = height - items.clientHeight;
      height = items.clientHeight;
      // The message field grows when it gets focus. What stood right above it still does.
      if (taken !== 0 && document.activeElement === composerRef.current) items.scrollTop += taken;
      else if (atBottom.current) showEnd(items);
    });
    observer.observe(content);
    observer.observe(items);
    return () => observer.disconnect();
  }, []);
  const flush = useCallback(() => {
    const pending = saving.current;
    saving.current = null;
    if (!pending) return;
    cancelAnimationFrame(pending.frame);
    pending.save();
  }, []);
  useEffect(() => flush, [key, flush]);
  /** `more` says that the history goes on below what is drawn, so its last row is not the end. */
  function rememberPosition(items: HTMLDivElement, more: boolean) {
    const near = !more && items.scrollHeight - items.scrollTop - items.clientHeight < 48;
    const up = items.scrollTop < lastTop.current;
    lastTop.current = items.scrollTop;
    // A picture that loads makes the thread longer. That is not the reader leaving the end.
    if (atBottom.current && !near && !up) return;
    atBottom.current = near;
    setShowJump(!atBottom.current);
    const top = atBottom.current ? "" : String(items.scrollTop);
    const save = () => write(key + ".top", top);
    if (saving.current) {
      saving.current.save = save;
      return;
    }
    saving.current = { save, frame: requestAnimationFrame(flush) };
  }
  function rememberSelection(input: HTMLTextAreaElement) {
    write(key + ".selection", input.selectionStart + "," + input.selectionEnd);
  }
  return { itemsRef, contentRef, composerRef, details, setDetails, showJump, toBottom, readHistory, rememberPosition, rememberSelection };
}
