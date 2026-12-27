import { api } from "./fixtures/threadApi";
import { pickInThreadMenu } from "./fixtures/threadMenu";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import type { ThreadItem } from "./contracts/ThreadItem";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";

const thread = { kind: "thread", id: SAMPLE_META.id } as const;

afterEach(() => { cleanup(); localStorage.clear(); });

describe("thread view", () => {
  it("requests checkout preparation only for the selected repository and releases it on exit", async () => {
    const prepareCheckout = vi.fn(async (_project: string | null) => {});
    const page = render(<App api={api(SAMPLE_THREAD, { prepareCheckout })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Choose a folder" }));
    expect(prepareCheckout).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("option", { name: /my-store/ }));
    await waitFor(() => expect(prepareCheckout).toHaveBeenCalledWith(SAMPLE_META.project));
    page.unmount();
    expect(prepareCheckout).toHaveBeenLastCalledWith(null);
  });

  it("pages older history and searches the entire thread", async () => {
    const items: ThreadItem[] = Array.from({ length: 60 }, (_, index) => ({
      type: "user", text: "Question " + index, attachments: [], at: SAMPLE_META.createdAt, steered: false,
    }));
    const view = { ...SAMPLE_THREAD, items, historyPageSize: 10 };
    render(<App api={api(view)} initial={thread} />);
    await screen.findByText("Question 59");
    expect(screen.queryByText("Question 49")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show earlier messages" }));
    expect(screen.getByText("Question 49")).toBeTruthy();
    expect(screen.queryByText("Question 0")).toBeNull();
    await pickInThreadMenu(/Find in thread/);
    // Opening find draws nothing more; a hit far back brings its own page.
    expect(screen.queryByText("Question 0")).toBeNull();
    fireEvent.change(screen.getByLabelText("Search messages"), { target: { value: "Question 0" } });
    expect(screen.getByText("Question 0").closest("[data-thread-match]")).toBeTruthy();
  });
  it("accepts a follow-up draft before the checkout exists and carries it into the thread", async () => {
    let finish!: (id: string) => void;
    const startThread = vi.fn(() => new Promise<string>(resolve => { finish = resolve; }));
    render(<App api={api(SAMPLE_THREAD, { startThread })} />);
    fireEvent.change(await screen.findByLabelText("Message"), { target: { value: "Prepare this checkout" } });
    const start = screen.getByRole("button", { name: "Start thread" });
    await waitFor(() => expect(start.hasAttribute("disabled")).toBe(false));
    fireEvent.click(start);
    expect(screen.getByText("Starting thread…")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Follow-up draft"), { target: { value: "Also check the tests" } });
    await act(async () => finish(SAMPLE_META.id));
    await screen.findByRole("button", { name: "Work details" });
    const box = screen.getByLabelText("Message") as HTMLTextAreaElement;
    expect(box.value).toBe("Also check the tests");
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: "" } });
    expect(startThread).toHaveBeenCalledTimes(1);
  });

  it("keeps both drafts editable when checkout fails", async () => {
    let reject!: (error: Error) => void;
    const startThread = () => new Promise<string>((_, fail) => { reject = fail; });
    render(<App api={api(SAMPLE_THREAD, { startThread })} />);
    fireEvent.change(await screen.findByLabelText("Message"), { target: { value: "First request" } });
    const start = screen.getByRole("button", { name: "Start thread" });
    await waitFor(() => expect(start.hasAttribute("disabled")).toBe(false));
    fireEvent.click(start);
    fireEvent.change(screen.getByLabelText("Follow-up draft"), { target: { value: "Queued" } });
    fireEvent.click(screen.getByRole("button", { name: "Send follow-up" }));
    fireEvent.change(screen.getByLabelText("Follow-up draft"), { target: { value: "More detail" } });
    await act(async () => reject(new Error("Checkout failed")));
    expect(screen.getByDisplayValue("First request")).toBeTruthy();
    expect(screen.getByDisplayValue("Queued")).toBeTruthy();
    expect((screen.getByLabelText("Recovered follow-ups") as HTMLTextAreaElement).value).toBe("More detail");
    expect(screen.getByText("Checkout failed.")).toBeTruthy();
  });

  it("sends follow-ups in order only after the new thread has an id", async () => {
    let finish!: (id: string) => void;
    const startThread = () => new Promise<string>(resolve => { finish = resolve; });
    const sendMessage = vi.fn(async () => {});
    render(<App api={api(SAMPLE_THREAD, { startThread, sendMessage })} />);
    fireEvent.change(await screen.findByLabelText("Message"), { target: { value: "Start" } });
    const start = screen.getByRole("button", { name: "Start thread" });
    await waitFor(() => expect(start.hasAttribute("disabled")).toBe(false));
    fireEvent.click(start);
    const box = screen.getByLabelText("Follow-up draft");
    for (const value of ["First", "Second"]) {
      fireEvent.change(box, { target: { value } });
      fireEvent.keyDown(box, { key: "Enter", ctrlKey: value === "Second" });
    }
    expect(sendMessage).not.toHaveBeenCalled();
    await act(async () => finish(SAMPLE_META.id));
    expect(sendMessage.mock.calls).toEqual([
      [SAMPLE_META.id, "First", [], false],
      [SAMPLE_META.id, "Second", [], true],
    ]);
  });

});
