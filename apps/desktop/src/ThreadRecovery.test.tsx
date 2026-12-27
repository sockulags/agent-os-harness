import { api } from "./fixtures/threadApi";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { App } from "./App";
import { thread } from "./fixtures/openThread";
import { SAMPLE_SHOTS } from "./fixtures/sample-media";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";

describe("spec 68: media in the thread", () => {
  it("tries a failed message again with its attachments", async () => {
    const calls = api({
      ...SAMPLE_THREAD,
      turnRunning: false,
      items: [
        { type: "user", text: "Check this view", attachments: SAMPLE_SHOTS, at: SAMPLE_META.createdAt, steered: false },
        { type: "error", message: "Session closed" },
      ],
    });
    render(<App api={calls} initial={thread} />);
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(calls.sendMessage).not.toHaveBeenCalled();
    fireEvent.click(retry);
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "Check this view", SAMPLE_SHOTS);
  });

  it("goes on instead of repeating a task that had begun when the agent stopped", async () => {
    const calls = api({
      ...SAMPLE_THREAD,
      turnRunning: false,
      items: [
        { type: "user", text: "Rename the files", attachments: [], at: SAMPLE_META.createdAt, steered: false },
        { type: "agent", text: "Three are done", at: SAMPLE_META.createdAt, media: [], diffs: [] },
        { type: "error", message: "agent connection closed; last stderr lines:" },
      ],
    });
    render(<App api={calls} initial={thread} />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, expect.stringContaining("already done"), []);
  });

  it("warns about repeated failures without stopping work until the user intervenes", async () => {
    const calls = api({ ...SAMPLE_THREAD, items: SAMPLE_THREAD.items.filter((item) => item.type !== "card"), repeatedFailure: { title: "Check forms", count: 3, worker: "w2" } });
    render(<App api={calls} initial={thread} />);
    const line = await screen.findByRole("status", { name: "Repeated failures" });
    expect(line.textContent).toContain("Check forms failed 3 times");
    expect(calls.stopWorker).not.toHaveBeenCalled();
    fireEvent.click(within(line).getByRole("button", { name: "Stop that step" }));
    expect(calls.stopWorker).toHaveBeenCalledWith(SAMPLE_META.id, "w2");
    expect(calls.stopTurn).not.toHaveBeenCalled();
  });

  it("spec 71: Continue after Harness closed mid-turn, ask for an update or stop a thread that seems stuck", async () => {
    const quiet = SAMPLE_THREAD.items.filter((item) => item.type !== "card");
    const calls = api({ ...SAMPLE_THREAD, items: quiet, turnRunning: false, interrupted: true });
    render(<App api={calls} initial={thread} />);
    const interrupted = await screen.findByRole("status", { name: "Interrupted" });
    fireEvent.click(within(interrupted).getByRole("button", { name: "Continue" }));
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, expect.stringContaining("Continue where you stopped"), []);
    cleanup();

    render(<App api={api({ ...SAMPLE_THREAD, items: quiet, turnRunning: false, interrupted: true, questionLost: true, queued: ["Then test"] })} initial={thread} />);
    const waiting = await screen.findByRole("status", { name: "Interrupted" });
    expect(waiting.textContent).toContain("waiting for your answer");
    expect(waiting.textContent).toContain("Send the waiting message");
    expect(within(waiting).queryByRole("button")).toBeNull();
    cleanup();

    const stuck = api({ ...SAMPLE_THREAD, items: quiet, stalled: true, lastActivityAt: new Date(Date.now() - 12 * 60_000).toISOString() });
    render(<App api={stuck} initial={thread} />);
    const line = await screen.findByRole("status", { name: "Seems stuck" });
    expect(line.textContent).toContain("Nothing new for 12 min");
    fireEvent.click(within(line).getByRole("button", { name: "Ask for an update" }));
    expect(stuck.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, expect.stringContaining("If you are stuck"), []);
    expect(stuck.steerTurn).not.toHaveBeenCalled();
    await waitFor(() => expect(stuck.steerTurn).toHaveBeenCalledExactlyOnceWith(SAMPLE_THREAD.meta.id));
    fireEvent.click(within(line).getByRole("button", { name: "Stop" }));
    expect(stuck.stopWorker).toHaveBeenCalledWith(SAMPLE_META.id, "w2");
    expect(stuck.stopTurn).toHaveBeenCalledWith(SAMPLE_THREAD.meta.id);
  });

  it("leaves queued work alone when the update request fails", async () => {
    const calls = api({ ...SAMPLE_THREAD, items: [], stalled: true, turnRunning: true, queued: ["Then test"] }, {
      sendMessage: async () => { throw new Error("Cannot send the update request."); },
    });
    render(<App api={calls} initial={thread} />);
    fireEvent.click(await screen.findByRole("button", { name: "Ask for an update" }));
    expect(await screen.findByText("Cannot send the update request.")).toBeTruthy();
    expect(calls.steerTurn).not.toHaveBeenCalled();
  });

  it("lets the open question speak before an interrupted or quiet turn", async () => {
    render(<App api={api({ ...SAMPLE_THREAD, turnRunning: false, interrupted: true, stalled: true })} initial={thread} />);
    const line = await screen.findByRole("status", { name: "Interrupted" });
    expect(line.textContent).toContain("It goes on when you answer.");
    expect(within(line).queryByRole("button")).toBeNull();
    expect(screen.queryByRole("status", { name: "Seems stuck" })).toBeNull();
  });

  it("spec 71: the context ring opens its numbers and Compact once no turn runs", async () => {
    const roomy = render(<App api={api({ ...SAMPLE_THREAD, turnRunning: false, workers: [] })} initial={thread} />);
    await screen.findByRole("heading", { name: SAMPLE_META.title });
    expect(screen.queryByRole("button", { name: /^Context/ })).toBeNull();
    roomy.unmount();

    const calls = api({ ...SAMPLE_THREAD, turnRunning: false, workers: [], context: { used: 124000, size: 200000 } });
    render(<App api={calls} initial={thread} />);
    fireEvent.click(await screen.findByRole("button", { name: "Context 62% full" }));
    expect(await screen.findByText(/124k of 200k tokens/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Compact" }));
    expect(calls.compactThread).toHaveBeenCalledWith(SAMPLE_META.id);
  });
});
