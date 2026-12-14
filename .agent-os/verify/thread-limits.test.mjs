import test from "node:test";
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
