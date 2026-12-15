import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ThreadItem } from "./contracts/ThreadItem";
import { SAMPLE_THREAD } from "./fixtures/sample-thread";
import { useHistoryWindow } from "./pages/useHistoryWindow";

const key = "harness.thread." + SAMPLE_THREAD.meta.id;
const items: ThreadItem[] = Array.from({ length: 60 }, (_, i) => ({
  type: "user", text: "Question " + i, attachments: [], at: SAMPLE_THREAD.meta.createdAt, steered: false,
}));
const view = { ...SAMPLE_THREAD, items, historyPageSize: 10 };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function observed(thread = view) {
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frame = callback; return 1; });
  vi.stubGlobal("cancelAnimationFrame", () => {});
  const box = document.createElement("div");
  let height = 400;
  Object.defineProperties(box, {
    scrollHeight: { get: () => height },
    clientHeight: { value: 400 },
  });
  const viewport = { current: box };
  const button = document.createElement("button");
  const hook = renderHook(({ thread, searching }) => {
    const history = useHistoryWindow(thread, searching, viewport);
    history.sentinel.current = button;
    return history;
  }, { initialProps: { thread, searching: false } });
  return { ...hook, box, fill: () => act(() => frame?.(0)), setHeight: (value: number) => { height = value; } };
}

it("fills an underfull viewport and prepends full pages without moving the visible rows", () => {
  const page = observed();
  expect(page.result.current.first).toBe(55);
  page.fill();
  expect(page.result.current.first).toBe(45);
  page.setHeight(800);
  page.fill();
  expect(page.result.current.first).toBe(45);
  page.box.scrollTop = 320;
  act(() => {
    page.result.current.earlier();
    page.setHeight(1200);
  });
  expect(page.result.current.first).toBe(35);
  expect(page.box.scrollTop).toBe(720);
  page.rerender({ thread: view, searching: true });
  expect(page.result.current.first).toBe(0);
});

it("restores the exact first entry of a previously expanded history", () => {
  localStorage.setItem(key + ".first", "23");
  localStorage.setItem(key + ".top", "320");
  const page = observed();
  page.setHeight(900);
  page.fill();
  expect(page.result.current.first).toBe(23);
});

it("keeps earlier unanswered questions in the first batch", () => {
  const card: ThreadItem = {
    type: "card", id: "ask", question: "Continue?", options: [], answer: null, dismissed: false,
    at: SAMPLE_THREAD.meta.createdAt, recommended: null, steps: [], auto: false,
  };
  const page = observed({ ...view, items: items.map((item, index) => index === 8 ? card : item) });
  expect(page.result.current.first).toBe(8);
});
