import { api } from "./fixtures/threadApi";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { recoverLaunches } from "./pages/launchNotes";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

async function start() {
  let finish!: (id: string) => void;
  const startThread = () => new Promise<string>(resolve => { finish = resolve; });
  let load!: (v: typeof SAMPLE_THREAD) => void;
  const threadView = () => new Promise<typeof SAMPLE_THREAD>(resolve => { load = resolve; });
  const sendMessage = vi.fn(async () => {}).mockRejectedValueOnce(new Error("Send failed"));
  render(<App api={api(SAMPLE_THREAD, { startThread, sendMessage, threadView })} restore />);
  fireEvent.change(await screen.findByLabelText("Message"), { target: { value: "Start" } });
  const button = screen.getByRole("button", { name: "Start thread" });
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
  fireEvent.click(button);
  const box = screen.getByLabelText("Follow-up draft");
  for (const value of ["Limit edits to docs", "Apply the plan"]) {
    fireEvent.change(box, { target: { value } });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: value === "Apply the plan" });
  }
  return { finish, show: () => load(SAMPLE_THREAD), box, sendMessage };
}

it("holds later instructions on failure, even across a reload and continued typing", async () => {
  const { finish, show, box, sendMessage } = await start();
  await act(async () => finish(SAMPLE_META.id));
  fireEvent.change(box, { target: { value: "Next draft" } });
  await act(async () => show());
  await screen.findByRole("button", { name: "Work details" });
  expect(sendMessage).toHaveBeenCalledTimes(1);
  expect(screen.getByDisplayValue("Next draft")).toBeTruthy();
  cleanup();
  render(<App api={api(SAMPLE_THREAD, { sendMessage })} initial={{ kind: "thread", id: SAMPLE_META.id }} restore />);
  const held = await screen.findByLabelText("Launch follow-ups");
  expect(held.textContent).toContain("Limit edits to docs");
  expect(held.textContent).toContain("Apply the plan");
  fireEvent.keyDown(screen.getByLabelText("Message"), { key: "Enter" });
  expect(sendMessage).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Send the first again" }));
  const next = await screen.findByRole("button", { name: "Send the first" });
  expect(sendMessage).toHaveBeenCalledTimes(2);
  fireEvent.click(next);
  await waitFor(() => expect(screen.queryByLabelText("Launch follow-ups")).toBeNull());
  expect(sendMessage).toHaveBeenLastCalledWith(SAMPLE_META.id, "Apply the plan", [], true);
  expect(screen.getByDisplayValue("Next draft")).toBeTruthy();
});

it("recovers launch notes before an ID exists without replay into a new thread", async () => {
  const { box, sendMessage } = await start();
  fireEvent.change(box, { target: { value: "Unsent draft" } });
  cleanup();
  recoverLaunches();
  recoverLaunches();
  render(<App api={api(SAMPLE_THREAD, { sendMessage })} restore />);
  const text = await screen.findByLabelText("Recovered follow-ups") as HTMLTextAreaElement;
  expect(text.value).toBe("Unsent draft");
  expect((screen.getByLabelText("Follow-up 1 · Sent as usual") as HTMLTextAreaElement).value).toBe("Limit edits to docs");
  expect((screen.getByLabelText("Follow-up 2 · Sent the other way") as HTMLTextAreaElement).value).toBe("Apply the plan");
  expect(sendMessage).not.toHaveBeenCalled();
});
