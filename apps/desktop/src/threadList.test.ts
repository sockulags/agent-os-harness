import { expect, it, vi } from "vitest";
import { createApi } from "./api";
import type { ListUpdate } from "./contracts/ListUpdate";
import type { ListVersion } from "./contracts/ListVersion";
import type { ThreadList } from "./contracts/ThreadList";
import type { ThreadRow } from "./contracts/ThreadRow";
import { SAMPLE_ROWS } from "./fixtures/sample-sidebar";
import recorded from "./fixtures/list-updates.json";
import { listReader } from "./threadList";

const NONE: ListVersion = { list: "", revision: 0 };
const row = (id: string, title = id): ThreadRow => ({ ...SAMPLE_ROWS[0]!, meta: { ...SAMPLE_ROWS[0]!.meta, id, title } });
const update = (revision: number, base: number | null, total: number, rows: ThreadRow[], places: number[] = [], removed: string[] = [], list = "run"): ListUpdate =>
  ({ version: { list, revision }, base, total, rows, places, removed });

it("rebuilds the app's own recorded answers after losses and a restart", async () => {
  const answers = recorded as Array<{ answer: ListUpdate; lost: boolean; whole: ThreadRow[] }>;
  let step = 0;
  let asked = NONE;
  const read = listReader(async (_, base) => {
    asked = base;
    const { answer, lost } = answers[step]!;
    if (lost) throw new Error("connection lost");
    return answer;
  });
  let held = NONE;
  for (const { answer, lost, whole } of answers) {
    const result = read(["any"]);
    if (lost) await expect(result).rejects.toThrow();
    else expect(await result).toEqual(whole);
    // The recording answers the version that this page must have asked with.
    expect(asked).toEqual(held);
    if (!lost) held = answer.version;
    step++;
  }
  expect(answers.some(({ lost }) => lost)).toBe(true);
  expect(answers.filter(({ answer }) => answer.base === null).length).toBeGreaterThan(1);
});

/** The other side of the wire, kept simple: each row's revision, and the ids that left. */
function app(run: string) {
  let revision = 0;
  const seen = new Map<string, { at: number; text: string | null }>();
  return (rows: ThreadRow[], held: ListVersion): ListUpdate => {
    revision++;
    const texts = new Map(rows.map(item => [item.meta.id, JSON.stringify(item)]));
    for (const id of new Set([...seen.keys(), ...texts.keys()])) {
      const text = texts.get(id) ?? null;
      if (seen.get(id)?.text !== text) seen.set(id, { at: revision, text });
    }
    const base = held.list === run && held.revision > 0 ? held.revision : null;
    const sent = rows.map((item, place) => ({ item, place })).filter(({ item }) => base === null || seen.get(item.meta.id)!.at > base);
    return structuredClone(update(revision, base, rows.length, sent.map(({ item }) => item), base === null ? [] : sent.map(({ place }) => place),
      base === null ? [] : [...seen].filter(([, { at, text }]) => text === null && at > base).map(([id]) => id), run));
  };
}

it("always holds the whole list after random changes, lost answers and restarts", async () => {
  for (let seed = 1; seed <= 100; seed++) {
    let state = seed;
    const below = (end: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor((state / 2 ** 32) * end);
    };
    let rows: ThreadRow[] = [];
    let answer = app("start");
    let lose = false;
    const viewers = [0, 1].map(() => listReader(async (_, base) => {
      const result = answer(rows, base);
      if (lose) throw new Error("connection lost");
      return result;
    }));
    for (let step = 0; step < 60; step++) {
      const at = below(rows.length || 1);
      const kind = below(5);
      const without = rows.filter((_, i) => i !== at);
      if (!rows.length || kind === 0) rows = [...rows.slice(0, at), row(`t${step}`), ...rows.slice(at)];
      else if (kind === 1) rows = without;
      else if (kind === 2) rows = rows.map((item, i) => i === at ? row(item.meta.id, `Renamed ${step}`) : item);
      else if (kind === 3) rows = [{ ...rows[at]!, lastActivity: `later ${step}` }, ...without];
      if (below(30) === 0) answer = app(`restart ${step}`);
      lose = below(4) === 0;
      const read = viewers[below(2)]!(below(6) ? ["any"] : undefined);
      if (lose) await expect(read).rejects.toThrow();
      else expect(await read, `seed ${seed}, step ${step}`).toEqual(rows);
    }
  }
});

it("reads everything once more when an answer does not fit its list", async () => {
  const [a, b] = [row("a"), row("b")];
  const wrong = [
    update(3, 2, 2, []),
    update(3, 1, 2, [], [], [], "another run"),
    update(3, 1, 3, []),
    update(3, 1, 3, [row("c")], [3]),
    update(3, 1, 2, [row("a")], []),
    update(3, 1, 2, [], [], ["a"]),
    update(3, 1, 1, [row("a")], [0]),
  ];
  for (const answer of wrong) {
    const load = vi.fn().mockResolvedValueOnce(update(1, null, 2, [a, b]))
      .mockResolvedValueOnce(answer).mockResolvedValueOnce(update(4, null, 1, [b]));
    const read = listReader(load);
    await read();
    expect(await read(["a"])).toEqual([b]);
    expect(load.mock.calls).toEqual([[null, NONE], [["a"], { list: "run", revision: 1 }], [null, NONE]]);
  }
});

it("keeps the objects of rows that did not change", async () => {
  const read = listReader(vi.fn().mockResolvedValueOnce(update(1, null, 3, [row("a"), row("b"), row("c")]))
    .mockResolvedValueOnce(update(2, 1, 3, [row("c", "First now")], [0]))
    .mockResolvedValueOnce(update(2, 2, 3, [])));
  const first = await read();
  const second = await read(["c"]);
  expect(second.map(item => item.meta.id)).toEqual(["c", "a", "b"]);
  expect(second[1]).toBe(first[0]);
  expect(await read(["c"])).toBe(second);
});

it("lays an answer on the list it was asked with, also when reads overlap", async () => {
  const answers: Array<(list: ThreadList) => void> = [];
  const load = vi.fn((_changed: string[] | null, _base: ListVersion) => new Promise<ThreadList>(resolve => answers.push(resolve)));
  const read = listReader(load);
  const first = read();
  answers[0]!(update(1, null, 1, [row("a")]));
  await first;
  const early = read(["a"]);
  const late = read(["b"]);
  answers[2]!(update(3, 1, 2, [row("a", "New"), row("b")], [0, 1]));
  expect((await late).map(item => item.meta.title)).toEqual(["New", "b"]);
  answers[1]!(update(2, 1, 1, [row("a", "New")], [0]));
  expect((await early).map(item => item.meta.title)).toEqual(["New"]);
  void read(["a"]);
  expect(load.mock.calls.at(-1)![1]).toEqual({ list: "run", revision: 3 });
  // Without named threads it does not trust what it holds.
  void read();
  expect(load.mock.calls.at(-1)).toEqual([null, NONE]);
});

it("works with an app from before this protocol", async () => {
  const rows = [row("a")];
  const call = vi.fn(async () => rows);
  const { listThreads } = createApi({ call: call as never, upload: vi.fn(), put: vi.fn(), listenTo: vi.fn(), source: vi.fn() });
  expect(await listThreads()).toBe(rows);
  expect(await listThreads(["a"])).toBe(rows);
  expect(call.mock.calls).toEqual([
    ["list_threads", { changed: null, base: NONE }],
    ["list_threads", { changed: ["a"], base: NONE }],
  ]);
});
