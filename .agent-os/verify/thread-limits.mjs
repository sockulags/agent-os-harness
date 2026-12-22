import assert from "node:assert/strict";

export function summary(samples) {
  assert.equal(samples.length, 20, "Expected 20 measured trials after warmup");
  assert.ok(samples.every(value => Number.isFinite(value) && value >= 0), "Invalid timing");
  const values = [...samples].sort((a, b) => a - b);
  return { median: (values[9] + values[10]) / 2, p95: values[18] };
}

// Hosts stall some checkouts by about 550 ms, so timings form two groups. When close to half of them
// stall, chance decides which group a median lands in. Two equal series of 20 differ by about three
// ranks, so the median may sit four ranks up Git's own samples, and p95 is held to Git's slowest one.
const RANKS = 4;
export function gitLimits(samples, margin) {
  assert.ok(Number.isFinite(margin) && margin >= 0, "Invalid Git floor margin");
  summary(samples);
  const values = [...samples].sort((a, b) => a - b);
  return { median: (values[9 + RANKS] + values[10 + RANKS]) / 2 + margin, p95: values[19] + margin };
}

// A flow with a Git floor may not beat the host's own `git worktree add`. Its limit rises to what
// Git allows plus a fixed Harness margin when Git alone is slower than the reference allows.
export function compare(reference, measured, floors = {}) {
  assert.deepEqual(Object.keys(measured).sort(), Object.keys(reference).sort(), "Missing or unexpected flow");
  return Object.entries(reference).map(([flow, samples]) => {
    const limit = summary(samples);
    const actual = summary(measured[flow]);
    assert.ok(limit.median > 0 && limit.p95 > 0);
    const row = { flow, blocking: flow !== "parallel", ...actual, referenceMedian: limit.median, referenceP95: limit.p95 };
    const ratio = Math.max(actual.median / limit.median, actual.p95 / limit.p95);
    const referenceOutcome = ratio > 1 ? "over" : ratio <= 0.1 ? "10x" : "within";
    const floor = floors[flow];
    if (floor) {
      const allowed = gitLimits(floor.samples, floor.margin);
      const git = summary(floor.samples);
      Object.assign(row, { referenceOutcome, floorMedian: git.median, floorP95: git.p95 });
      limit.median = Math.max(limit.median, allowed.median);
      limit.p95 = Math.max(limit.p95, allowed.p95);
      Object.assign(row, { limitMedian: limit.median, limitP95: limit.p95 });
    }
    // Keep the tenfold claim tied to the original reference even on a slow host.
    const over = actual.median > limit.median || actual.p95 > limit.p95;
    return { ...row, outcome: over ? "over" : referenceOutcome === "10x" ? "10x" : "within" };
  });
}
