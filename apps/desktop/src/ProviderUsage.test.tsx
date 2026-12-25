import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { ProviderUsage } from "./contracts/ProviderUsage";
import { sampleUsage } from "./fixtures/sample-usage";
import { MatrixPage } from "./pages/MatrixPage";
import { SAMPLE_MATRIX } from "./sample-matrix";

afterEach(cleanup);

const idle = { running: false, provider: null, error: null, lines: [] };
// Every provider Harness may use, so that each shows its usage.
const MATRIX = { ...SAMPLE_MATRIX, providers: SAMPLE_MATRIX.providers.map((p) => ({ ...p, gateMode: p.gateMode ?? "default" })) };
const loaded = { state: "ready" as const, matrix: MATRIX };
const ready = SAMPLE_MATRIX.providers.filter((p) => p.status === "ready").map((p) => p.provider);

it("shows the last reading at once and reads only stale providers again", async () => {
  const fresh = sampleUsage("claude");
  const old: ProviderUsage = { ...sampleUsage("codex"), readAt: 1000 };
  const refreshProviderUsage = vi.fn(async (provider: string) => sampleUsage(provider));
  render(<MatrixPage loaded={loaded} probe={idle} onRunProbe={vi.fn()}
    usage={{ providerUsage: async () => [fresh, old], refreshProviderUsage }} />);

  const claude = await screen.findByRole("group", { name: "Usage for Claude" });
  expect(within(claude).getByRole("meter", { name: "5-hour left" }).getAttribute("aria-valuenow")).toBe("22");
  expect(within(claude).getByText("22 % left")).toBeTruthy();
  expect(within(claude).getByText("USD 12.40 of extra usage spent")).toBeTruthy();
  expect(within(screen.getByRole("region", { name: "Claude" })).getByText("Max plan")).toBeTruthy();
  // Per-model limits wait behind a link so the card keeps to the account's own limits.
  expect(within(claude).queryByRole("listitem", { name: "Opus weekly limit" })).toBeNull();
  fireEvent.click(within(claude).getByRole("button", { name: "Show 2 more limits" }));
  expect(within(claude).getByRole("listitem", { name: "Opus weekly limit" })).toBeTruthy();

  await screen.findByText("Credits left 4.50");
  expect(refreshProviderUsage.mock.calls.map(([provider]) => provider).sort())
    .toEqual(ready.filter((p) => p !== "claude").sort());
});

it("keeps the last figures when a read fails and says why", async () => {
  const before = sampleUsage("claude");
  const refreshProviderUsage = vi.fn(async (): Promise<ProviderUsage> => {
    throw new Error("claude did not answer");
  });
  render(<MatrixPage loaded={loaded} probe={idle} onRunProbe={vi.fn()}
    usage={{ providerUsage: async () => [before], refreshProviderUsage }} />);
  const claude = await screen.findByRole("group", { name: "Usage for Claude" });
  fireEvent.click(within(screen.getByRole("region", { name: "Claude" })).getByRole("button", { name: "Details" }));
  fireEvent.click(screen.getByRole("button", { name: "Read usage for Claude" }));
  expect(await within(claude).findByText(/Last reading failed\. Claude did not answer/)).toBeTruthy();
  expect(within(claude).getByText("22 % left")).toBeTruthy();
});

it("says plainly when a provider reports no usage", async () => {
  const providers = MATRIX.providers.map((p) => (p.provider === "gemini" ? { ...p, status: "ready" as const } : p));
  render(<MatrixPage loaded={{ state: "ready", matrix: { ...SAMPLE_MATRIX, providers } }} probe={idle} onRunProbe={vi.fn()}
    usage={{ providerUsage: async () => [sampleUsage("gemini")], refreshProviderUsage: async (p) => sampleUsage(p) }} />);
  const gemini = await screen.findByRole("region", { name: "Gemini" });
  expect(await within(gemini).findByText("Gemini does not report account usage to Harness.")).toBeTruthy();
  expect(within(gemini).queryByRole("button", { name: "Read usage for Gemini" })).toBeNull();
});
