import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import type { HistoryWindow } from "./contracts/HistoryWindow";
import type { ThreadItem } from "./contracts/ThreadItem";
import type { ThreadUpdate } from "./contracts/ThreadUpdate";
import { api } from "./fixtures/threadApi";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { savedOpening } from "./pages/earlierHistory";
import { threadReader } from "./threadUpdates";

const thread = { kind: "thread", id: SAMPLE_META.id } as const;
const reply = (text: string): ThreadItem => ({ type: "agent", text, at: "2026-12-10T14:00:00.000Z", media: [], diffs: [] });
const items = Array.from({ length: 100 }, (_, i) => reply(i % 50 ? "Reply " + i : "Needle " + i));
const worker = { ...SAMPLE_THREAD.workers[0]!, id: "w1", state: "done" as const, items: [reply("First step"), reply("Last step")] };

/** Answers as the computer does, always with a complete view, a few rows at a time. */
function computer(view = { ...SAMPLE_THREAD, items, workers: [worker] }, portion = 30) {
  const load = vi.fn(async (_id: string, _previous: number | null, { needs }: HistoryWindow): Promise<ThreadUpdate> => {
    const need = (id: string | null) => needs.find(row => row.worker === id);
    const start = need(null)?.held ?? view.items.length - 10;
    const from = Math.max(need(null)?.from ?? start, start - portion);
    const steps = need(worker.id)?.from ?? worker.items.length;
    return {
      revision: 1, base: null, main: { prefix: 0, suffix: 0 }, workers: [{ prefix: 0, suffix: 0 }],
      view: { ...view, items: view.items.slice(start), workers: [{ ...worker, items: [] }] },
      part: { omitted: [start, worker.items.length], older: [
        { worker: null, start: from, items: view.items.slice(from, start) },
        { worker: worker.id, start: steps, items: worker.items.slice(steps) },
      ] },
    };
  });
  const read = threadReader(load);
  return { load, api: api(view, { threadView: id => read(id, savedOpening(id)), wantHistory: read.want }) };
}

afterEach(() => { cleanup(); localStorage.clear(); });

it("opens with the newest rows and finds words in all of them", async () => {
  const { load, api } = computer();
  render(<App api={api} initial={thread} />);
  await screen.findByText("Reply 99");
  expect(load).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Reply 89")).toBeNull();
  fireEvent.keyDown(window, { key: "f", ctrlKey: true });
  fireEvent.change(await screen.findByLabelText("Search messages"), { target: { value: "needle" } });
  expect(screen.getByText("Loading older messages…")).toBeTruthy();
  await screen.findByText("1 of 2");
  expect(load).toHaveBeenCalledTimes(4);
});

it("goes back a page at a time from the button", async () => {
  const { load, api } = computer();
  render(<App api={api} initial={thread} />);
  fireEvent.click(await screen.findByRole("button", { name: "Show earlier messages" }));
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  fireEvent.click(await screen.findByRole("button", { name: "Show earlier messages" }));
  await screen.findByText("Reply 80");
});

it("opens at the saved row", async () => {
  localStorage.setItem(`harness.thread.${SAMPLE_META.id}.first`, "42");
  localStorage.setItem(`harness.thread.${SAMPLE_META.id}.top`, "10");
  const { load, api } = computer();
  render(<App api={api} initial={thread} />);
  await screen.findByText("Reply 42");
  expect(load).toHaveBeenCalledTimes(1);
});

it("loads a worker's steps when they are opened", async () => {
  const { load, api } = computer();
  render(<App api={api} initial={thread} />);
  fireEvent.click(await screen.findByRole("button", { name: /^Details: Work overview/ }));
  const card = within(await screen.findByRole("dialog"));
  fireEvent.click(card.getByRole("button", { name: /^Show builder w1/ }));
  expect(load).toHaveBeenCalledTimes(1);
  fireEvent.click(card.getByRole("button", { name: /^Show (the change|what it did)/ }));
  expect(card.getByText("Loading older steps…")).toBeTruthy();
  await card.findByText("First step");
  expect(card.queryByText("Loading older steps…")).toBeNull();
});
