import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { summary, compare } from "./thread-limits.mjs";

test("reject missing, partial and malformed samples", () => {
  assert.throws(() => compare({ launch: [] }, {}));
  assert.throws(() => summary(Array(19).fill(1)));
  assert.throws(() => summary([...Array(19).fill(2), NaN]));
});

test("enforce both percentiles without rounding up to the tenfold target", () => {
  const reference = { launch: Array(20).fill(10) };
  const check = (value, tail) => compare(reference, { launch: [...Array(18).fill(value), tail, 20] })[0].outcome;
  assert.equal(check(1, 1), "10x");
  assert.equal(check(1, 1.01), "within");
  assert.equal(check(10, 10), "within");
  assert.equal(check(1, 10.01), "over");
  assert.equal(check(11, 11), "over");
});

test("only parallel timing is advisory and its samples remain mandatory", () => {
  const { samples } = JSON.parse(readFileSync(new URL("thread-reference.json", import.meta.url), "utf8"));
  const reference = { ...samples, prepared: samples.workspace };
  const slow = Object.fromEntries(Object.entries(reference).map(([flow, values]) =>
    [flow, values.map(value => value + 10000)]));
  const results = compare(reference, slow);
  assert.ok(results.every(row => row.outcome === "over"));
  assert.deepEqual(results.filter(row => !row.blocking).map(row => row.flow), ["parallel"]);
  assert.equal(results.filter(row => row.blocking).length, 19);
  assert.throws(() => compare(reference, { ...slow, parallel: slow.parallel.slice(1) }));
  assert.throws(() => compare(reference, { ...slow, parallel: Array(20).fill(NaN) }));
  delete slow.parallel;
  assert.throws(() => compare(reference, slow));
});
