import { App } from "./App";
import { api } from "./fixtures/threadApi";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ThreadReview } from "./contracts/ThreadReview";
import type { ThreadView } from "./contracts/ThreadView";
import { SAMPLE_THREAD } from "./fixtures/sample-thread";
import { ReviewDialog, useThreadReview, type LoadArtifact, type LoadReview } from "./pages/ThreadReview";
import { WorkCard } from "./pages/WorkCard";

const snapshot: ThreadReview = {
  run: SAMPLE_THREAD.run.run,
  scope: "Current checkout since this run began.",
  files: ["form.ts"],
  diff: "-old\n+new",
  summary: "Submitted and read back the address.",
  claims: [
    { claim: "Keeps postal codes", verdict: "VERIFIED", check: "read saved order", artifacts: [{ path: "before.txt", side: "before" }, { path: "after/order.txt", side: "after" }] },
    { claim: "Faster than before", verdict: "NOT VERIFIED", check: "no baseline", artifacts: [{ path: "missing.txt", side: "after" }] },
  ],
  decisions: ["Kept the original column order."],
  reviews: ["Separate review found one edge case."],
  warnings: ["May contain other edits."],
};

/** A thread whose user asked for proof, so its evidence has a row. */
const ASKED: ThreadView = {
  ...SAMPLE_THREAD,
  items: [...SAMPLE_THREAD.items, { type: "user", at: SAMPLE_THREAD.meta.createdAt, text: "/proof", attachments: [], steered: false }],
};

function Panel({ view = ASKED, load, artifact }: { view?: ThreadView; load: LoadReview; artifact?: LoadArtifact }) {
  const review = useThreadReview(view, load, artifact);
  return (
    <>
      <WorkCard view={view} review={review} Item={() => null} onStop={() => {}} />
      {review && <ReviewDialog review={review} title={view.meta.title} />}
    </>
  );
}

afterEach(cleanup);

describe("Thread review", () => {
  it("keeps the acceptance check and quality issue visible, including work without delegates", async () => {
    const run = { ...SAMPLE_THREAD.run, acceptance: "a saved postcode survives reload", qualityIssue: "Missing baseline" };
    const view = { ...ASKED, run, workers: [], subagents: [], plan: [] };
    const load = vi.fn(async () => snapshot);
    const { rerender } = render(<Panel load={load} view={view} />);
    const panel = within(screen.getByRole("region", { name: "Work overview" }));
    expect(panel.getByText("Done when a saved postcode survives reload")).toBeTruthy();
    fireEvent.click(panel.getByText("Verification needs attention"));
    expect(panel.getByText("Missing baseline")).toBeTruthy();
    expect(await panel.findByText("1/2 confirmed")).toBeTruthy();
    rerender(<Panel load={load} view={{ ...view, now: "Reading a file" }} />);
    expect(load).toHaveBeenCalledExactlyOnceWith(view.meta.id, false);
  });

  it("loads the diff on demand and separates saved evidence, decisions and review", async () => {
    const load = vi.fn(async (_id: string, diff = false) => ({ ...snapshot, diff: diff ? snapshot.diff : "" }));
    render(<Panel load={load} />);
    expect(await screen.findByText("1 file")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Changes/ }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByText("+new")).toBeTruthy();
    expect(load).toHaveBeenLastCalledWith(SAMPLE_THREAD.meta.id, true);
    expect(dialog.getByText("May contain other edits.")).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Verification" }));
    expect(dialog.getByText("NOT VERIFIED")).toBeTruthy();
    expect(dialog.getByText("after/order.txt")).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Review" }));
    expect(dialog.getByText(snapshot.reviews[0]!)).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Decisions" }));
    expect(dialog.getByText(snapshot.decisions[0]!)).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("shows before and after beside the right claim and keeps unavailable evidence visible", async () => {
    const load = vi.fn(async () => snapshot);
    const artifact = vi.fn(async (_id: string, _run: string, path: string) => {
      if (path === "missing.txt") throw new Error("Missing file");
      return { kind: "text" as const, content: path.startsWith("before") ? "150" : "0150" };
    });
    render(<Panel load={load} artifact={artifact} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Evidence/ }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(artifact).not.toHaveBeenCalled();
    fireEvent.click(await dialog.findByRole("button", { name: /Before.*before.txt/ }));
    fireEvent.click(dialog.getByRole("button", { name: /After.*after\/order.txt/ }));
    expect(await dialog.findByText("0150")).toBeTruthy();
    expect(dialog.getByText("150")).toBeTruthy();
    expect(artifact).toHaveBeenCalledWith(SAMPLE_THREAD.meta.id, snapshot.run, "after/order.txt");
    fireEvent.click(dialog.getByRole("button", { name: /After.*missing.txt/ }));
    expect(await dialog.findByText(/Missing file/)).toBeTruthy();
    expect(dialog.getByText("0150")).toBeTruthy();
    expect(dialog.getByText("NOT VERIFIED")).toBeTruthy();
  });

  it("ignores an older thread's late response", async () => {
    let finish!: (data: ThreadReview) => void;
    const pending = new Promise<ThreadReview>((resolve) => { finish = resolve; });
    const load = vi.fn(async (id: string) => id === SAMPLE_THREAD.meta.id ? pending : { ...snapshot, files: ["a.ts", "b.ts"] });
    const { rerender } = render(<Panel load={load} />);
    const next = { ...SAMPLE_THREAD, meta: { ...SAMPLE_THREAD.meta, id: "another" } };
    rerender(<Panel load={load} view={next} />);
    expect(await screen.findByText("2 files")).toBeTruthy();
    await act(async () => finish(snapshot));
    expect(screen.queryByText("1 file")).toBeNull();
    expect(screen.getByText("2 files")).toBeTruthy();
  });

  it("allows retry after an unreadable snapshot", async () => {
    const load = vi.fn(async () => snapshot).mockRejectedValueOnce(new Error("Unavailable"));
    render(<Panel load={load} />);
    fireEvent.click(await screen.findByRole("button", { name: "Review unavailable" }));
    expect(await within(await screen.findByRole("dialog")).findByText(snapshot.summary!)).toBeTruthy();
  });
});

it.each(["wide", "narrow"])("loads a review only when its %s panel opens", async mode => {
  localStorage.clear();
  const view = { ...ASKED, turnRunning: false };
  const load = vi.fn(async () => snapshot);
  const calls = api(view, { threadReview: load });
  render(<App api={calls} initial={{ kind: "thread", id: view.meta.id }} />);
  const button = await screen.findByRole("button", {
    name: mode === "wide" ? "Work details" : "Work overview, 1 of 2 workers done",
  });
  expect(load).not.toHaveBeenCalled();
  fireEvent.click(button);
  const container = mode === "wide" ? screen.getByRole("region", { name: "Workers" }) : await screen.findByRole("dialog");
  expect(await within(container).findByText("1/2 confirmed")).toBeTruthy();
  expect(load).toHaveBeenCalledExactlyOnceWith(view.meta.id, false);
  fireEvent.click(within(container).getByText("Evidence"));
  const review = await screen.findByRole("dialog", { name: /^Review ·/ });
  expect(await within(review).findByText("Keeps postal codes")).toBeTruthy();
});

it("keeps stale evidence inspectable without counting it as a current pass", async () => {
  const load = vi.fn(async (): Promise<ThreadReview> => ({
    ...snapshot,
    verification: { status: "stale", revision: "a".repeat(40), outcome: "Export addresses",
      criteria: ["Keeps postal codes", "Exports CSV"], retired: ["Saves locally"] },
  }));
  render(<Panel load={load} />);
  fireEvent.click(await screen.findByText("Evidence out of date"));
  const dialog = within(await screen.findByRole("dialog"));
  expect(await dialog.findByText("Exports CSV")).toBeTruthy();
  expect(dialog.getByText("Missing")).toBeTruthy();
  expect(dialog.getByText("Reported pass")).toBeTruthy();
  expect(dialog.getByText(/No longer required · Saves locally/)).toBeTruthy();
  expect(dialog.getByText("aaaaaaaaaa")).toBeTruthy();
  expect(dialog.queryByText("VERIFIED")).toBeNull();
  expect(dialog.getByRole("button", { name: /Before.*before.txt/ })).toBeTruthy();
});

it("invalidates the review even when the decision changes during a running turn", async () => {
  const load = vi.fn(async () => snapshot);
  const view = { ...ASKED, turnRunning: true };
  const { rerender } = render(<Panel load={load} view={view} />);
  await screen.findByText("1/2 confirmed");
  rerender(<Panel load={load} view={{...view, run: {...view.run, planRevision: view.run.planRevision + 1}}} />);
  await screen.findByText("1/2 confirmed");
  expect(load).toHaveBeenCalledTimes(2);
});
