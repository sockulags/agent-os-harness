import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { api } from "./fixtures/threadApi";
import { SAMPLE_CHOICES, SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { ModePicker } from "./pages/ModePicker";

afterEach(cleanup);

it("shows the confirmed mode and prevents changes during active work", () => {
  const onChange = vi.fn();
  const { rerender } = render(<ModePicker mode="work" supported onChange={onChange} />);
  const work = screen.getByRole("button", { name: "Work" });
  const explore = screen.getByRole("button", { name: "Explore" });
  fireEvent.click(explore);
  expect(onChange).toHaveBeenCalledWith("explore");
  expect(work.getAttribute("aria-pressed")).toBe("true");
  rerender(<ModePicker mode="explore" busy supported onChange={onChange} />);
  expect(explore.getAttribute("aria-pressed")).toBe("true");
  expect(work).toHaveProperty("disabled", true);
  rerender(<ModePicker mode="explore" supported={false} onChange={onChange} />);
  expect(explore).toHaveProperty("disabled", true);
  fireEvent.click(work);
  expect(onChange).toHaveBeenLastCalledWith("work");
});

it.each(["plan", "read-only"])("offers Explore in both composers independently of the Work mode with %s", async (readOnlyMode) => {
  const calls = api({ ...SAMPLE_THREAD, workers: [], turnRunning: false }, {
    mainAgents: async () => [{ ...SAMPLE_CHOICES[0]!, mode: "default", readOnlyMode }],
  });
  const first = render(<App api={calls} />);
  const input = await screen.findByLabelText("Message");
  const explore = screen.getByRole("button", { name: "Explore" });
  expect(explore).toHaveProperty("disabled", false);
  fireEvent.click(explore);
  fireEvent.change(input, { target: { value: "Compare" } });
  fireEvent.click(screen.getByRole("button", { name: "Start thread" }));
  expect(calls.startThread).toHaveBeenCalledWith("claude", null, "Compare", expect.objectContaining({ mode: "explore" }));
  first.unmount();
  render(<App api={calls} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
  const toggle = await screen.findByRole("button", { name: "Explore" });
  expect(toggle).toHaveProperty("disabled", false);
  fireEvent.click(toggle);
  expect(calls.changeChoice).toHaveBeenCalledWith(SAMPLE_META.id, expect.objectContaining({ mode: "explore" }));
});

it("does not mistake the write gate for an Explore check", async () => {
  const calls = api(SAMPLE_THREAD, {
    mainAgents: async () => [{ ...SAMPLE_CHOICES[0]!, mode: "read-only" }],
  });
  render(<App api={calls} />);
  await screen.findByLabelText("Message");
  expect(screen.getByRole("button", { name: "Explore" })).toHaveProperty("disabled", true);
});
