import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import type { Api } from "./api";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";
import { refreshQueue, reuseHistory, reuseRows } from "./threadRefresh";
import { SAMPLE_ROWS } from "./fixtures/sample-sidebar";

afterEach(cleanup);

it("keeps unchanged sidebar rows by id when a different thread moves", () => {
  const rows = structuredClone(SAMPLE_ROWS);
  expect(reuseRows(SAMPLE_ROWS, rows)).toBe(SAMPLE_ROWS);
  rows[0]!.meta.title = "Renamed";
  const changed = reuseRows(SAMPLE_ROWS, rows.reverse());
  expect(changed.at(-1)).not.toBe(SAMPLE_ROWS[0]);
  expect(changed[0]).toBe(SAMPLE_ROWS.at(-1));
});

it("coalesces sidebar notifications without dropping distinct thread ids", async () => {
  const listen = vi.fn<Api["onThreadChanged"]>(() => () => undefined);
  const listThreads = vi.fn<Api["listThreads"]>(async () => []);
  await act(async () => { render(<App api={api(SAMPLE_THREAD, { listThreads, onThreadChanged: listen })} />); });
  const change = listen.mock.calls[0]![0];
  await act(async () => { change("a"); change("b"); change("c"); change("b"); });
  expect(listThreads.mock.calls).toEqual([[undefined], [["a"]], [["b", "c"]]]);
});

it("falls back to a full snapshot after a failed partial read during a burst", async () => {
  const listen = vi.fn<Api["onThreadChanged"]>(() => () => undefined);
  const listThreads = vi.fn<Api["listThreads"]>(async () => []);
  await act(async () => { render(<App api={api(SAMPLE_THREAD, { listThreads, onThreadChanged: listen })} />); });
  listThreads.mockRejectedValueOnce(new Error("read failed"));
  const change = listen.mock.calls[0]![0];
  await act(async () => { change("a"); change("b"); });
  expect(listThreads.mock.calls).toEqual([[undefined], [["a"]], [undefined]]);
});

it("streams into the running turn without rendering the window again", async () => {
  const listen = vi.fn<Api["onThreadLive"]>(() => () => undefined);
  const title = vi.fn(() => SAMPLE_META.title);
  const view = { ...SAMPLE_THREAD, meta: { ...SAMPLE_META, get title() { return title(); } } };
  const client = api(view, { onThreadLive: listen });
  await act(async () => { render(<App api={client} initial={{ kind: "thread", id: SAMPLE_META.id }} />); });
  expect(listen).toHaveBeenCalledTimes(1);
  expect(title).toHaveBeenCalled();
  title.mockClear();
  const stream = listen.mock.calls.at(-1)![0];
  act(() => stream({ id: SAMPLE_META.id, live: { text: "Fresh words", thought: false } }));
  act(() => stream({ id: "another", live: { text: "Wrong thread", thought: false } }));
  expect(screen.getByText("Fresh words")).toBeTruthy();
  expect(title).not.toHaveBeenCalled();
});

it("does not repeat words that have become a message", async () => {
  const listen = vi.fn<Api["onThreadLive"]>(() => () => undefined);
  const view = { ...SAMPLE_THREAD, turnRunning: true, live: null, items: [{ type: "agent" as const, text: "All of it is done", at: "", media: [], diffs: [] }] };
  await act(async () => { render(<App api={api(view, { onThreadLive: listen })} initial={{ kind: "thread", id: SAMPLE_META.id }} />); });
  const stream = listen.mock.calls.at(-1)![0];
  act(() => stream({ id: SAMPLE_META.id, live: { text: "All of it is done", thought: false } }));
  expect(screen.getAllByText("All of it is done")).toHaveLength(1);
  act(() => stream({ id: SAMPLE_META.id, live: { text: "Something new", thought: false } }));
  expect(screen.getByText("Something new")).toBeTruthy();
});

it("retains unchanged JSON rows and replaces changed nested values", () => {
  const prior = SAMPLE_THREAD;
  const copy = structuredClone(prior);
  expect(reuseHistory(prior, copy).items).toBe(prior.items);
  const turn = copy.items.find(item => item.type === "turn")!;
  turn.items.push({ type: "thought", text: "New thought" });
  const result = reuseHistory(prior, copy);
  expect(result.items[0]).toBe(prior.items[0]);
  expect(result.items).toContain(turn);
  expect(result.items).toEqual(copy.items);
  copy.meta.id = "another";
  expect(reuseHistory(prior, copy)).toBe(copy);
});

it("bounds overlapping reads, follows up after a burst and discards cancelled work", async () => {
  const pending: Array<(value: number) => void> = [];
  const read = vi.fn(() => new Promise<number>(resolve => pending.push(resolve)));
  const apply = vi.fn();
  const refresh = refreshQueue(read, apply, vi.fn());
  for (let i = 0; i < 200; i++) refresh();
  expect(read).toHaveBeenCalledTimes(1);
  pending[0]!(1);
  await Promise.resolve();
  expect(read).toHaveBeenCalledTimes(2);
  pending[1]!(2);
  await Promise.resolve();
  expect(apply).toHaveBeenLastCalledWith(2);
  refresh();
  refresh();
  refresh.cancel();
  refresh();
  pending[3]!(4);
  pending[2]!(3);
  await Promise.resolve();
  expect(read).toHaveBeenCalledTimes(4);
  expect(apply).toHaveBeenLastCalledWith(4);
});

it("recovers after a failed read without losing a queued update", async () => {
  const read = vi.fn().mockRejectedValueOnce("obsolete").mockResolvedValueOnce("current");
  const apply = vi.fn();
  const fail = vi.fn();
  const refresh = refreshQueue(read, apply, fail);
  refresh();
  refresh();
  await Promise.resolve();
  await Promise.resolve();
  expect(fail).not.toHaveBeenCalled();
  expect(apply).toHaveBeenCalledWith("current");
});
