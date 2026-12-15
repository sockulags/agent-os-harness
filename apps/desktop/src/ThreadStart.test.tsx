import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("thread starts", () => {
  it.each(["start", "rerun"])("keeps a later thread selection after a slow %s", async (action) => {
    const started = deferred<string>();
    const launch = vi.fn(() => started.promise);
    const threadView = vi.fn(async (id: string) => {
      if (id !== SAMPLE_META.id) throw new Error("unreadable thread");
      return { ...SAMPLE_THREAD, turnRunning: false };
    });
    const calls = api(SAMPLE_THREAD, { startThread: launch, rerunThread: launch, threadView });
    render(<App api={calls} />);
    const existing = await screen.findByRole("button", { name: SAMPLE_META.title });
    if (action === "start") {
      const input = screen.getByLabelText("Message");
      fireEvent.change(input, { target: { value: "Start another job" } });
      fireEvent.keyDown(input, { key: "Enter" });
    } else {
      fireEvent.contextMenu(existing);
      fireEvent.click(await screen.findByRole("menuitem", { name: "Run again" }));
    }
    expect(launch).toHaveBeenCalledTimes(1);
    fireEvent.click(existing);
    await screen.findByPlaceholderText("Message the main agent");
    await act(async () => started.resolve("new-thread"));
    const box = screen.getByLabelText("Message");
    fireEvent.change(box, { target: { value: "Continue here" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "Continue here", []);
    expect(threadView).not.toHaveBeenCalledWith("new-thread");
  });

  it("does not display a different thread returned for the requested ID", async () => {
    const calls = api();
    render(<App api={calls} initial={{ kind: "thread", id: "another-thread" }} />);
    await screen.findByText("The requested thread did not match the loaded thread.");
    expect(screen.queryByRole("region", { name: "Workers" })).toBeNull();
    expect(screen.getByRole("button", { name: "Start thread" })).toBeTruthy();
    expect(calls.sendMessage).not.toHaveBeenCalled();
  });

  it("allows retry after failure but never submits a pending start twice", async () => {
    const started = deferred<string>();
    const startThread = vi.fn(async () => SAMPLE_META.id).mockImplementationOnce(() => started.promise);
    render(<App api={api(SAMPLE_THREAD, { startThread })} />);
    const button = await screen.findByRole("button", { name: "Start thread" }) as HTMLButtonElement;
    const input = screen.getByLabelText("Message");
    fireEvent.change(input, { target: { value: "Start once" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.click(button);
    expect(startThread).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Follow-up draft")).toBeTruthy();
    await act(async () => started.reject(new Error("Start failed")));
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(startThread).toHaveBeenCalledTimes(2);
    await screen.findByRole("region", { name: "Workers" });
  });
});
