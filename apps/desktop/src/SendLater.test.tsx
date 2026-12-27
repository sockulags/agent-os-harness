import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import type { ProviderUsage } from "./contracts/ProviderUsage";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";
import { roomAgain } from "./pages/QuotaNotice";

afterEach(() => { cleanup(); localStorage.clear(); });

const initial = { kind: "thread", id: SAMPLE_META.id } as const;
const now = Math.floor(Date.now() / 1000);
const usage = (...windows: [used: number, resetsAt: number | null][]): ProviderUsage => ({
  provider: "claude", supported: true, problem: null, readAt: now, account: {
    plan: null, checkedAt: now, creditBalance: null, creditsUsed: null, extraSpend: null, billed: null,
    windows: windows.map(([usedPercent, resetsAt]) => ({ scope: null, minutes: 300, usedPercent, resetsAt })),
  },
});
const reset = now + 2 * 3600;
const low = { providerUsage: async () => [usage([97, reset])], refreshProviderUsage: async () => usage([97, reset]) };

it("waits for the last nearly used limit and never guesses a time", () => {
  expect(roomAgain(usage([95, now + 100], [92, now + 900], [40, now + 9000]), now)).toBe(now + 960);
  expect(roomAgain(usage([95, now + 100], [92, null]), now)).toBeNull();
  expect(roomAgain(usage([95, now - 1]), now)).toBeNull();
  expect(roomAgain(undefined, now)).toBeNull();
});

it("keeps the draft's message in an idle thread until the limit starts over", async () => {
  const sendLater = vi.fn(async () => undefined);
  const calls = api({ ...SAMPLE_THREAD, turnRunning: false, workers: [], subagents: [] }, { ...low, sendLater });
  render(<App api={calls} initial={initial} />);
  const notice = within(await screen.findByRole("status", { name: "Usage limit" }));
  expect(notice.queryByRole("button", { name: /^Send / })).toBeNull();
  const composer = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
  fireEvent.change(composer, { target: { value: "Go on" } });
  fireEvent.click(await notice.findByRole("button", { name: /^Send when it resets/ }));
  expect(composer.value).toBe("");
  await vi.waitFor(() => expect(sendLater).toHaveBeenCalledWith(SAMPLE_META.id, "Go on", [], reset + 60));
  expect(calls.sendMessage).not.toHaveBeenCalled();
});

it("gives the draft back when the thread cannot keep it", async () => {
  const sendLater = vi.fn(async () => { throw new Error("Review the waiting messages first."); });
  render(<App api={api({ ...SAMPLE_THREAD, turnRunning: false, workers: [], subagents: [] }, { ...low, sendLater })} initial={initial} />);
  await screen.findByRole("status", { name: "Usage limit" });
  fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Go on" } });
  fireEvent.click(await screen.findByRole("button", { name: /^Send when it resets/ }));
  expect(await screen.findByText("Review the waiting messages first.")).toBeTruthy();
  expect(await screen.findByDisplayValue("Go on")).toBeTruthy();
});

it("offers no later time while the agent works", async () => {
  render(<App api={api({ ...SAMPLE_THREAD, turnRunning: true }, { ...low, sendLater: vi.fn(async () => undefined) })} initial={initial} />);
  const notice = await screen.findByRole("status", { name: "Usage limit" });
  fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Go on" } });
  expect(within(notice).queryByRole("button", { name: /^Send / })).toBeNull();
});

it("starts a new thread whose first message waits", async () => {
  const calls = api(SAMPLE_THREAD, low);
  render(<App api={calls} />);
  await screen.findByRole("status", { name: "Usage limit" });
  fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Fix the search" } });
  fireEvent.click(await screen.findByRole("button", { name: /^Send when it resets/ }));
  expect(calls.startThread).toHaveBeenCalledWith("claude", null, "Fix the search", expect.anything(), [], reset + 60);
});

it("says when a waiting message goes and lets it go sooner", async () => {
  const calls = api({ ...SAMPLE_THREAD, turnRunning: false, queued: ["Go on"], waitsFor: { type: "time", at: reset } });
  render(<App api={calls} initial={initial} />);
  expect(await screen.findByText(/^Sends .*\d\d:\d\d if Harness is open$/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Send now" }));
  await vi.waitFor(() => expect(calls.steerTurn).toHaveBeenCalledWith(SAMPLE_META.id));
});
