import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { App } from "./App";
import { api } from "./fixtures/threadApi";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

async function detach() {
  let reject!: (error: Error) => void;
  let resolve!: (id: string) => void;
  const startThread = vi.fn(() => new Promise<string>((yes, no) => { resolve = yes; reject = no; }));
  const calls = api(SAMPLE_THREAD, { startThread });
  render(<App api={calls} restore />);
  const existing = await screen.findByRole("button", { name: SAMPLE_META.title });
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Prepare this checkout" } });
  const button = screen.getByRole("button", { name: "Start thread" });
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
  fireEvent.click(button);
  const draft = screen.getByLabelText("Follow-up draft");
  fireEvent.change(draft, { target: { value: "Queued" } });
  fireEvent.keyDown(draft, { key: "Enter" });
  fireEvent.change(draft, { target: { value: "Not yet sent" } });
  fireEvent.click(existing);
  await screen.findByRole("button", { name: "Work details" });
  return { reject, resolve, calls };
}

async function goBack() {
  fireEvent.click(screen.getByRole("button", { name: "New thread" }));
  return await screen.findByPlaceholderText("Describe the outcome or ask a question") as HTMLTextAreaElement;
}

it("keeps queued and draft follow-ups after a detached launch fails", async () => {
  const { reject, calls } = await detach();
  await act(async () => reject(new Error("Checkout failed")));
  expect(screen.queryByText("Checkout failed")).toBeNull();
  expect((await goBack()).value).toBe("Prepare this checkout");
  expect(screen.getByDisplayValue("Queued")).toBeTruthy();
  expect((screen.getByLabelText("Recovered follow-ups") as HTMLTextAreaElement).value).toBe("Not yet sent");
  expect(calls.sendMessage).not.toHaveBeenCalled();
});

it("never delivers the failed follow-ups to another launch", async () => {
  const { reject, calls } = await detach();
  const input = await goBack();
  fireEvent.change(input, { target: { value: "Different job" } });
  await act(async () => reject(new Error("Checkout failed")));
  expect(input.value).toBe("Different job");
  expect(screen.getByDisplayValue("Queued")).toBeTruthy();
  expect((screen.getByLabelText("Recovered follow-ups") as HTMLTextAreaElement).value).toBe("Not yet sent");
  vi.mocked(calls.startThread).mockResolvedValueOnce(SAMPLE_META.id);
  fireEvent.click(screen.getByRole("button", { name: "Start thread" }));
  await screen.findByRole("button", { name: "Work details" });
  expect(calls.sendMessage).not.toHaveBeenCalled();
  await goBack();
  expect(screen.getByDisplayValue("Queued")).toBeTruthy();
  expect((screen.getByLabelText("Recovered follow-ups") as HTMLTextAreaElement).value).toBe("Not yet sent");
});
