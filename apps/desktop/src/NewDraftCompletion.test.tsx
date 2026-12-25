import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { api } from "./fixtures/threadApi";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it.each(["settings", "reopen", "edit"])("clears only the submitted draft after %s", async route => {
  let finish!: (id: string) => void;
  const startThread = vi.fn(() => new Promise<string>(resolve => { finish = resolve; }));
  const threadView = async (id: string) => ({ ...SAMPLE_THREAD, meta: { ...SAMPLE_META, id } });
  render(<App api={api(SAMPLE_THREAD, { startThread, threadView })} restore />);
  const existing = await screen.findByRole("button", { name: SAMPLE_META.title });
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Only once" } });
  fireEvent.click(screen.getByRole("button", { name: "Start thread" }));
  expect(startThread).toHaveBeenCalledTimes(1);
  if (route === "settings") {
    fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
    fireEvent.click(await screen.findByRole("button", { name: "Close settings" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  } else {
    fireEvent.click(existing);
    await screen.findByRole("button", { name: "Work details" });
    fireEvent.click(screen.getByRole("button", { name: "New thread" }));
  }
  if (route === "edit") fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Next job" } });
  await act(async () => finish("just-started"));
  if (route === "settings" && screen.queryByRole("button", { name: "Work details" })) {
    fireEvent.click(screen.getByRole("button", { name: "New thread" }));
  }
  expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe(route === "edit" ? "Next job" : "");
  if (route !== "edit") {
    fireEvent.click(screen.getByRole("button", { name: "Start thread" }));
    expect(startThread).toHaveBeenCalledTimes(1);
  }
});
