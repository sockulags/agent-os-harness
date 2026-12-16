import { expect, it, vi } from "vitest";
import { threadReader } from "./threadUpdates";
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
  expect(load.mock.calls).toEqual([["a", null], ["a", 1], ["a", 2], ["a", null]]);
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
