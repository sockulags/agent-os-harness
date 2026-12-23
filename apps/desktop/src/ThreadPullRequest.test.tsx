import { api } from "./fixtures/threadApi";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { thread } from "./fixtures/openThread";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";

describe("thread view", () => {
  it("opens the PR from Markdown and the review card in the system browser", async () => {
    const url = "https://github.com/example/project/pull/110";
    const blocked = { reason: "Pending", needsReview: true, worker: null, reviewState: null, pullRequest: url };
    const openWebLink = vi.fn(async () => undefined);
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false, run: { ...SAMPLE_THREAD.run, blocked },
      items: [{ type: "agent", text: "[**PR #110**](" + url + ")", media: [], diffs: [], at: SAMPLE_META.createdAt }],
    }, { openWebLink });
    render(<App api={calls} initial={thread} />);
    fireEvent.click(await screen.findByText("PR #110"));
    fireEvent.click(screen.getByRole("link", { name: "View PR" }));
    expect(openWebLink.mock.calls).toEqual([[url], [url]]);
  });

  it("keeps historical review information and links without starting work", async () => {
    const blocked = {
      reason: "Independent review is missing.", needsReview: true, worker: null, reviewState: null,
      pullRequest: "https://github.com/example/project/pull/106",
    };
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false, run: { ...SAMPLE_THREAD.run, blocked } });
    render(<App api={calls} initial={thread} />);
    const panel = await screen.findByRole("status", { name: "Run blocked" });
    expect(panel.textContent).toContain("Waiting for review");
    expect(within(panel).getByRole("link", { name: "View PR" }).getAttribute("href")).toBe(blocked.pullRequest);
    expect(within(panel).queryByRole("button", { name: "Start review" })).toBeNull();
    expect(calls.sendMessage).not.toHaveBeenCalled();
  });

  it("opens a legacy review without replaying the old prompt", async () => {
    const blocked = {
      reason: "Recheck the current unit", needsReview: true, worker: "w2", reviewState: "done" as const,
      pullRequest: null, refreshReview: true,
    };
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false, run: { ...SAMPLE_THREAD.run, blocked } });
    const result = render(<App api={calls} initial={thread} />);
    await screen.findByRole("status", { name: "Run blocked" });
    result.rerender(<App api={calls} initial={thread} />);
    expect(screen.queryByRole("button", { name: "Review again" })).toBeNull();
    expect(screen.queryByText("Continue with findings")).toBeNull();
    expect(calls.sendMessage).not.toHaveBeenCalled();
  });

  it.each(["queued", "running"] as const)("shows a %s review with the reason work is blocked", async (reviewState) => {
    const blocked = { reason: "Check the change before release", needsReview: true, worker: "w2", reviewState, pullRequest: null };
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false, run: { ...SAMPLE_THREAD.run, blocked } });
    render(<App api={calls} initial={thread} />);
    const panel = within(await screen.findByRole("status", { name: "Run blocked" }));
    expect(panel.getByText(reviewState === "queued" ? "Independent review queued" : "Independent review in progress")).toBeTruthy();
    expect(panel.getByText(blocked.reason)).toBeTruthy();
    expect(panel.queryByRole("button", { name: "Start review" })).toBeNull();
  });

  it("keeps a blocked check separate from a returned review", async () => {
    const blocked = { reason: "Test server unavailable", needsReview: false, worker: null, reviewState: null, pullRequest: null };
    const view = { ...SAMPLE_THREAD, turnRunning: false };
    render(<App api={api({ ...view, run: { ...view.run, blocked } })} initial={thread} />);
    expect((await screen.findByRole("status", { name: "Run blocked" })).textContent).toContain("Test server unavailable");
    expect(screen.queryByText("Start review")).toBeNull();
    cleanup();
    const calls = api({ ...view, run: { ...view.run, blocked: { ...blocked, needsReview: true, worker: "w2", reviewState: "done", reason: "Check findings" } } });
    render(<App api={calls} initial={thread} />);
    const review = within(await screen.findByRole("status", { name: "Run blocked" }));
    expect(review.getByText("Review returned")).toBeTruthy();
    expect(review.queryByRole("button", { name: "Continue with findings" })).toBeNull();
    expect(calls.sendMessage).not.toHaveBeenCalled();
  });
});
