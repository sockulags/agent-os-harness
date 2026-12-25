import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { TokenSummary } from "./contracts/TokenSummary";
import { sampleTokens } from "./fixtures/sample-tokens";
import { localDays, tokens } from "./lib/tokens";
import { MatrixPage } from "./pages/MatrixPage";
import { SAMPLE_MATRIX } from "./sample-matrix";

afterEach(cleanup);

const idle = { running: false, provider: null, error: null, lines: [] };
const loaded = { state: "ready" as const, matrix: {
  ...SAMPLE_MATRIX, providers: SAMPLE_MATRIX.providers.map((p) => ({ ...p, status: "ready" as const })),
} };
const none = { input: 0, output: 0, turns: 0, unreported: 0, unclear: 0 };

function show(tokenUse: (today: number, week: number) => Promise<TokenSummary>, onOpenThread = vi.fn()) {
  render(<MatrixPage loaded={loaded} probe={idle} onRunProbe={vi.fn()} usage={{ tokenUse }} onOpenThread={onOpenThread} />);
  return onOpenThread;
}

/** The counts wait behind each provider's details. */
const openDetails = async () => (await screen.findAllByRole("button", { name: "Details" })).forEach((button) => fireEvent.click(button));

const cells = (table: HTMLElement) => within(table).getAllByRole("row").slice(1)
  .map((row) => [...row.children].map((cell) => (cell.textContent ?? "").replaceAll(" /", "")));

it("shows today and 7 days per model, with a total for several models", async () => {
  const tokenUse = vi.fn(async () => sampleTokens);
  show(tokenUse);
  const { today, week } = localDays(new Date());
  expect(tokenUse).toHaveBeenCalledWith(today, week);
  await openDetails();
  expect(cells(await screen.findByRole("table", { name: "Tokens Harness used with Claude" }))).toEqual([
    ["Opus 5.5", "48k in91k out", "412k in638k out"],
    ["Sonnet 5.5", "None", "39k in72k out"],
    ["All models", "48k in91k out", "451k in710k out"],
  ]);
  expect(cells(screen.getByRole("table", { name: "Tokens Harness used with Codex" }))).toHaveLength(1);
  expect(within(screen.getByRole("region", { name: "Claude" })).getByText("2 turns not counted")).toBeTruthy();
});

it("says that Gemini reports nothing and never shows a zero for it", async () => {
  show(async () => sampleTokens);
  await openDetails();
  const gemini = await screen.findByRole("region", { name: "Gemini" });
  expect(await within(gemini).findByText(/Gemini does not tell Harness how many tokens a turn uses/)).toBeTruthy();
  expect(within(gemini).queryByRole("table", { name: /^Tokens/ })).toBeNull();
});

it("says when an adapter's numbers may not be for one turn", async () => {
  const unclear = { ...none, turns: 3, unclear: 3 };
  show(async () => ({ providers: [{ provider: "codex", models: [{ model: null, today: none, week: unclear }] }], threads: [], skipped: 1 }));
  await openDetails();
  expect(cells(await screen.findByRole("table", { name: "Tokens Harness used with Codex" }))).toEqual([["Model not reported", "None", "Not counted"]]);
  expect(screen.getByTitle(/3 turns left out/)).toBeTruthy();
  expect(screen.getByText("1 damaged line could not be read.")).toBeTruthy();
});

it("opens a heavy thread, and names a deleted one only as deleted", async () => {
  const open = show(async () => sampleTokens);
  const list = await screen.findByRole("list", { name: "Heaviest threads in the last 7 days" });
  fireEvent.click(within(list).getByRole("button", { name: "Speed up the search page" }));
  expect(open).toHaveBeenCalledWith("t5");
  expect(within(list).getByText("Deleted thread")).toBeTruthy();
  expect(within(list).getAllByRole("button")).toHaveLength(3);
});

it("draws the page once the counts have arrived or failed, so they never push it down", async () => {
  let fail: (reason: Error) => void = () => undefined;
  show(() => new Promise((_, reject) => { fail = reject; }));
  expect(screen.queryByRole("region", { name: "Claude" })).toBeNull();
  fail(new Error("disk error"));
  expect((await screen.findByRole("alert")).textContent).toBe("Could not read token use. Disk error.");
  expect(screen.getByRole("region", { name: "Claude" })).toBeTruthy();
});

it("keeps the tokens of a provider that has no card", async () => {
  render(<MatrixPage loaded={{ state: "ready", matrix: null }} probe={idle} onRunProbe={vi.fn()} usage={{ tokenUse: async () => sampleTokens }} />);
  expect(await screen.findByRole("table", { name: "Tokens Harness used with Codex" })).toBeTruthy();
});

it("starts the days at local midnight, also over a month's end", () => {
  const { today, week } = localDays(new Date(2026, 2, 3, 15, 30));
  expect(new Date(today)).toEqual(new Date(2026, 2, 3));
  expect(new Date(week)).toEqual(new Date(2026, 1, 25));
  expect([999, 1499, 1_250_000, 2_000_000].map(tokens)).toEqual(["999", "1k", "1.3M", "2M"]);
});
