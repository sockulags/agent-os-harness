import { expect, it, vi } from "vitest";
import { EARLIER, missing, threadReader } from "./threadUpdates";
import type { HistoryWindow } from "./contracts/HistoryWindow";
import type { ThreadUpdate } from "./contracts/ThreadUpdate";
import { SAMPLE_THREAD } from "./fixtures/sample-thread";

function response(id: string, revision: number, base: number | null, text: string, prefix = 0, suffix = 0): ThreadUpdate {
  const items = text.split("").map(message => ({ type: "error" as const, message }));
  return {
    revision, base, main: { prefix, suffix }, workers: [],
    view: { ...SAMPLE_THREAD, meta: { ...SAMPLE_THREAD.meta, id }, items, workers: [] },
  };
}

it("keeps unchanged objects on an earlier edit and recovers after a missing revision", async () => {
  const load = vi.fn().mockResolvedValueOnce(response("a", 1, null, "abc"))
    .mockResolvedValueOnce(response("a", 2, 1, "X", 1, 1))
    .mockResolvedValueOnce(response("a", 4, 3, "", 3))
    .mockResolvedValueOnce(response("a", 5, null, "abcd"));
  const read = threadReader(load);
  const a = await read("a");
  const b = await read("a");
  expect(b.items).toEqual(response("a", 2, null, "aXc").view.items);
  expect(b.items[2]).toBe(a.items[2]);
  expect((await read("a")).items).toHaveLength(4);
  expect(load.mock.calls.map(([id, base]) => [id, base])).toEqual([["a", null], ["a", 1], ["a", 2], ["a", null]]);
});

/** A reply that leaves out `omitted` old items and brings some of them back at `start`. */
function partial(update: ThreadUpdate, omitted: number, older?: { start: number; text: string }): ThreadUpdate {
  const part = { omitted: [omitted, ...update.workers.map(() => 0)], older: older ? [{ worker: null, start: older.start, items: response("a", 0, null, older.text).view.items }] : [] };
  return { ...update, part };
}

it("keeps every item at its own index while older ones are missing and a turn goes on", async () => {
  const load = vi.fn().mockResolvedValueOnce(partial(response("a", 1, null, "ef"), 4))
    .mockResolvedValueOnce(partial(response("a", 2, 1, "g", 6), 0))
    .mockResolvedValueOnce(partial(response("a", 3, 2, "h", 7), 0, { start: 2, text: "cd" }))
    .mockResolvedValueOnce(partial(response("a", 3, 3, "", 8), 0, { start: 0, text: "ab" }));
  const read = threadReader(load);
  const first = await read("a", { since: "2026", held: null });
  expect(first.items.slice(0, 4)).toEqual([EARLIER, EARLIER, EARLIER, EARLIER]);
  expect(first.items.slice(4)).toEqual(response("a", 0, null, "ef").view.items);
  expect(missing((await read("a")).items)).toBe(4);
  expect(read.want("a", 0)).toBe(true);
  expect(missing((await read("a")).items)).toBe(2);
  expect((await read("a")).items).toEqual(response("a", 0, null, "abcdefgh").view.items);
  const asked = load.mock.calls.map(([, , history]) => history as HistoryWindow);
  expect(asked[0]).toMatchObject({ since: "2026", needs: [] });
  expect(asked.slice(1).map(({ since, needs }) => [since, needs])).toEqual([
    [null, [{ worker: null, held: 4, from: 4 }]],
    [null, [{ worker: null, held: 4, from: 0 }]],
    [null, [{ worker: null, held: 2, from: 0 }]],
  ]);
});

it("asks once for the same rows, and again when that read failed", async () => {
  let fail = (_: Error) => {};
  const load = vi.fn().mockResolvedValueOnce(partial(response("a", 1, null, "ef"), 4))
    .mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
  const read = threadReader(load);
  await read("a");
  expect(read.want("b", 0)).toBe(false);
  expect(read.want("a", 2)).toBe(true);
  const lost = read("a");
  expect(read.want("a", 2)).toBe(false);
  expect(read.want("a", 0)).toBe(true);
  fail(new Error("The connection was cut."));
  await expect(lost).rejects.toThrow();
  expect(read.want("a", 0)).toBe(true);
});

it("asks a complete reply for the rows and the worker it already had", async () => {
  const worker = { ...SAMPLE_THREAD.workers[0]!, id: "w1", items: [] };
  const first = response("a", 1, null, "ef");
  first.view.workers = [worker];
  first.workers = [{ prefix: 0, suffix: 0 }];
  first.part = { omitted: [4, 3], older: [] };
  const load = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(response("a", 9, 8, "x")).mockResolvedValueOnce(response("a", 9, null, "abcdef"));
  const read = threadReader(load);
  expect(missing((await read("a")).workers[0]!.items)).toBe(3);
  read.want("a", 0, "w1");
  // A computer that knows nothing of windows sends everything, without `part`.
  expect((await read("a")).items).toEqual(response("a", 0, null, "abcdef").view.items);
  const needs = [{ worker: null, held: 4, from: 4 }, { worker: "w1", held: 3, from: 0 }];
  expect(load.mock.calls.slice(1)).toEqual([["a", 1, expect.objectContaining({ needs })], ["a", null, expect.objectContaining({ needs })]]);
});

it("never restores another worker's history or another thread's response", async () => {
  const worker = SAMPLE_THREAD.workers[0]!;
  const full = response("a", 1, null, "abc");
  full.view.workers = [{ ...worker, id: "w1", items: full.view.items }];
  full.workers = [{ prefix: 0, suffix: 0 }];
  const changed = response("a", 2, 1, "def");
  changed.view.workers = [{ ...worker, id: "w2", items: [] }];
  changed.workers = [{ prefix: 3, suffix: 0 }];
  const load = vi.fn().mockResolvedValueOnce(full).mockResolvedValueOnce(changed)
    .mockResolvedValueOnce(response("a", 3, null, "def")).mockResolvedValueOnce(full);
  const read = threadReader(load);
  await read("a");
  expect((await read("a")).workers).toEqual([]);
  await expect(read("b")).rejects.toThrow();
});

it("reconstructs a worker append without reading the whole transcript", async () => {
  const full = response("a", 1, null, "abc");
  const extra = response("a", 2, 1, "d");
  for (const item of [full, extra]) {
    item.view.workers = [{ ...SAMPLE_THREAD.workers[0]!, id: "w1", items: item.view.items }];
    item.workers = [{ prefix: item.base ? 3 : 0, suffix: 0 }];
  }
  const read = threadReader(vi.fn().mockResolvedValueOnce(full).mockResolvedValueOnce(extra));
  const first = await read("a");
  const second = await read("a");
  expect(second.workers[0]?.items).toEqual(response("a", 0, null, "abcd").view.items);
  expect(second.workers[0]?.items[0]).toBe(first.workers[0]?.items[0]);
});
