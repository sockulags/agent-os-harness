import assert from "node:assert/strict";

export function summary(samples) {
  assert.equal(samples.length, 20, "Expected 20 measured trials after warmup");
  assert.ok(samples.every(value => Number.isFinite(value) && value >= 0), "Invalid timing");
  const values = [...samples].sort((a, b) => a - b);
  return { median: (values[9] + values[10]) / 2, p95: values[18] };
}

export function compare(reference, measured) {
  assert.deepEqual(Object.keys(measured).sort(), Object.keys(reference).sort(), "Missing or unexpected flow");
  return Object.entries(reference).map(([flow, samples]) => {
    const limit = summary(samples);
    const actual = summary(measured[flow]);
    assert.ok(limit.median > 0 && limit.p95 > 0);
    const ratio = Math.max(actual.median / limit.median, actual.p95 / limit.p95);
    // U131 temporarily tracks three concurrent starts without enforcing their timings.
    return { flow, blocking: flow !== "parallel", ...actual, referenceMedian: limit.median, referenceP95: limit.p95,
      outcome: ratio > 1 ? "over" : ratio <= 0.1 ? "10x" : "within" };
  });
}
