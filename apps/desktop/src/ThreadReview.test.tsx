import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ThreadReview } from "./contracts/ThreadReview";
import type { ThreadView } from "./contracts/ThreadView";
import { SAMPLE_THREAD } from "./fixtures/sample-thread";
import { ReviewDialog, useThreadReview, type LoadReview } from "./pages/ThreadReview";
import { WorkCard } from "./pages/WorkCard";

const snapshot: ThreadReview = {
  run: SAMPLE_THREAD.run.run,
  scope: "Current checkout since this run began.",
  files: ["form.ts"],
  diff: "-old\n+new",
  summary: "Submitted and read back the address.",
  claims: [
    { claim: "Keeps postal codes", verdict: "VERIFIED", check: "read saved order", artifacts: ["after/order.txt"] },
    { claim: "Faster than before", verdict: "INCONCLUSIVE", check: "no baseline", artifacts: [] },
  ],
  decisions: ["Kept the original column order."],
  reviews: ["Separate review found one edge case."],
  warnings: ["May contain other edits."],
};

function Panel({ view = SAMPLE_THREAD, load }: { view?: ThreadView; load: LoadReview }) {
  const review = useThreadReview(view, load);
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
    const view = { ...SAMPLE_THREAD, run, workers: [], subagents: [], plan: [] };
    const load = vi.fn(async () => snapshot);
    const { rerender } = render(<Panel load={load} view={view} />);
    const panel = within(screen.getByRole("region", { name: "Work overview" }));
    expect(panel.getByText("Done when a saved postcode survives reload")).toBeTruthy();
    fireEvent.click(panel.getByText("Verification needs attention"));
    expect(panel.getByText("Missing baseline")).toBeTruthy();
    expect(await panel.findByText("1/2 passed")).toBeTruthy();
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
    expect(dialog.getByText("INCONCLUSIVE")).toBeTruthy();
    expect(dialog.getByText("after/order.txt")).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Review" }));
    expect(dialog.getByText(snapshot.reviews[0]!)).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Decisions" }));
    expect(dialog.getByText(snapshot.decisions[0]!)).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("ignores an older thread's late response", async () => {
    let finish!: (data: ThreadReview) => void;
    const pending = new Promise<ThreadReview>((resolve) => { finish = resolve; });
    const load = vi.fn(async (id: string) => id === SAMPLE_THREAD.meta.id ? pending : { ...snapshot, files: [] });
    const { rerender } = render(<Panel load={load} />);
    const next = { ...SAMPLE_THREAD, meta: { ...SAMPLE_THREAD.meta, id: "another" } };
    rerender(<Panel load={load} view={next} />);
    expect(await screen.findByText("0 files")).toBeTruthy();
    await act(async () => finish(snapshot));
    expect(screen.queryByText("1 file")).toBeNull();
    expect(screen.getByText("0 files")).toBeTruthy();
  });

  it("allows retry after an unreadable snapshot", async () => {
    const load = vi.fn(async () => snapshot).mockRejectedValueOnce(new Error("Unavailable"));
    render(<Panel load={load} />);
    fireEvent.click(await screen.findByRole("button", { name: "Review unavailable" }));
    expect(await within(await screen.findByRole("dialog")).findByText(snapshot.summary!)).toBeTruthy();
  });
});
