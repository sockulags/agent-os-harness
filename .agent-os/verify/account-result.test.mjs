import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { accountResult } from "./account-result.mjs";

const contract = readFileSync(new URL("../../apps/desktop/src/contracts/CheckId.ts", import.meta.url), "utf8");
const ids = [...contract.matchAll(/"([a-zA-Z]+)"/g)].map(match => match[1]);
function probe() {
  return { provider: "codex", status: "ready", command: "private command", modes: ["default", "plan"],
    gateMode: "default", readOnlyMode: "plan", checks: ids.map(id => ({ id, status: "pass", detail: "private prompt" })) };
}
const result = (...providers) => accountResult("codex", "signed in", { providers });

test("records every probe result and keeps private details out", () => {
  const summary = result(probe());
  assert.deepEqual(Object.keys(summary.checks), ids);
  assert.equal(summary.passed, true);
  assert.equal(summary.explore, true);
  assert.doesNotMatch(JSON.stringify(summary), /private/);
});

test("a prompt alone cannot confirm gated work, cancel or resume", () => {
  for (const id of ["start", "write", "mcpTool", "gateRefusedWrite", "cancel", "resume"]) {
    const report = probe();
    report.checks.find(c => c.id === id).status = "fail";
    assert.equal(result(report).passed, false, id);
  }
  assert.equal(result({ ...probe(), gateMode: null }).work, false);
  assert.equal(result().passed, false);
  assert.equal(result(probe(), probe()).passed, false);
  assert.equal(result({ ...probe(), checks: [...probe().checks, { id: "prompt", status: "pass" }] }).passed, false);
  assert.equal(accountResult("codex", "unconfirmed", { providers: [probe()] }).passed, false);
  assert.equal(accountResult("claude", "ACP only", { providers: [{...probe(), provider:"claude"}] }).passed, false);
});

test("reports optional modes and the Agy login distinction independently", () => {
  const provider = { ...probe(), provider: "gemini", readOnlyMode: null };
  const summary = accountResult("gemini", "ACP only", { providers: [provider] });
  assert.equal(summary.explore, false);
  assert.equal(summary.passed, true);
});
