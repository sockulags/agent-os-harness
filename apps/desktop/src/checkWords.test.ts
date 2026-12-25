import { expect, it } from "vitest";

import source from "../../../crates/contracts/src/probe.rs?raw";
import type { CheckStatus } from "./contracts/CheckStatus";
import type { ProviderReport } from "./contracts/ProviderReport";
import { CHECKS, installHelp, problemsIn, progressWords } from "./pages/checkWords";
import { SAMPLE_MATRIX } from "./sample-matrix";

const claude = SAMPLE_MATRIX.providers[0]!;

function report(changes: Partial<ProviderReport>, statuses: Record<string, [CheckStatus, string]> = {}): ProviderReport {
  const checks = claude.checks.map((check) => {
    const [status, detail] = statuses[check.id] ?? [check.status, check.detail];
    return { ...check, status, detail };
  });
  return { ...claude, checks, ...changes };
}

it("uses the same titles as the command line", () => {
  const titles = [...source.matchAll(/CheckId::(\w+) => "([^"]+)"/g)].map(([, id = "", title]) => [id.charAt(0).toLowerCase() + id.slice(1), title]);
  expect(Object.fromEntries(titles)).toEqual(Object.fromEntries(Object.entries(CHECKS).map(([id, words]) => [id, words.title])));
});

it("explains a saved report by its ids, whatever titles it was saved with", () => {
  const old = report({}, { gateRefusedWrite: ["fail", "raw words"], cancel: ["fail", "slow"] });
  old.checks.forEach((check) => { check.title = "Gate-refused write never reaches disk"; });
  const problems = problemsIn(old);
  // The one that can touch files comes first.
  expect(problems.map((problem) => problem.title)).toEqual(["Claude is not used, because it could change files without asking you", "Claude did not stop in the last test"]);
  expect(problems[0]).toMatchObject({ unsafe: true, detail: "raw words" });
});

it("does not promise that files are safe when the write test itself stopped", () => {
  const [problem] = problemsIn(report({ status: "error", statusDetail: "no answer within 180 s; stderr: boom" }, { gateRefusedWrite: ["error", "no answer within 180 s"] }));
  expect(problem?.unsafe).toBe(true);
  expect(problem?.means).toContain("may change files without asking you");
  expect(problem?.detail).toContain("stderr: boom");
});

it("shows how to sign in once, and keeps a real failure beside it", () => {
  const signedOut = { status: "notSignedIn", statusDetail: "Run `claude`, then `/login`." } as const;
  const problems = problemsIn(report(signedOut, { prompt: ["error", "auth required"], write: ["fail", "no file"] }));
  expect(problems.map((problem) => problem.title)).toEqual(["Claude is not signed in", "Claude could not change a file"]);
  expect(problems[0]).toMatchObject({ means: signedOut.statusDetail, detail: "auth required" });
});

it("says what to install", () => {
  expect(installHelp(report({ statusDetail: "`npx.cmd` was not found on PATH" })).help).toContain("Install Node.js");
  expect(installHelp(report({ statusDetail: "Install Antigravity CLI 1.5.26 or newer." }))).toEqual({ help: "Install Antigravity CLI 1.5.26 or newer.", detail: null });
});

it("turns the test's log into words", () => {
  expect(progressWords([])).toBe("Starting…");
  expect(progressWords(["codex: starting npx.cmd -y adapter"])).toBe("Starting Codex…");
  expect(progressWords(["codex: MCP tool", "codex: pid 7, 1.0 MB, CPU 2 ms"])).toBe("Testing Codex: Can use Harness's tools");
  expect(progressWords(["Gemini: testing an instruction during a running turn"])).toBe("Gemini: testing an instruction during a running turn");
});
