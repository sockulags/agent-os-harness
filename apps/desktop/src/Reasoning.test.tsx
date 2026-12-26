import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { App } from "./App";
import { SAMPLE_CHOICES, SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";
import { lastLevels, offeredLevel, rememberLevel } from "./pages/lastLevels";

afterEach(() => { cleanup(); localStorage.clear(); });

it("starts a thread on the picked level and offers it again next time", async () => {
  const calls = api();
  const { unmount } = render(<App api={calls} />);
  const button = await screen.findByRole("button", { name: "Model, effort and permissions" });
  expect(button.textContent).toContain("Medium effort");
  fireEvent.click(button);
  fireEvent.click(await screen.findByRole("menuitemradio", { name: "High" }));
  expect(button.textContent).toContain("High effort");
  const box = screen.getByLabelText("Message");
  fireEvent.change(box, { target: { value: "Fix the postcode" } });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(calls.startThread).toHaveBeenCalledWith("claude", null, "Fix the postcode", { model: null, thoughtLevel: "high", trust: "standard" });
  unmount();
  render(<App api={api()} />);
  expect((await screen.findByRole("button", { name: "Model, effort and permissions" })).textContent).toContain("High effort");
});

it("changes only the open thread's level and keeps its model and trust", async () => {
  const view = { ...SAMPLE_THREAD, turnRunning: false };
  const calls = api(view);
  render(<App api={calls} initial={{ kind: "thread", id: view.meta.id }} />);
  fireEvent.click(await screen.findByRole("button", { name: "Model, effort and permissions" }));
  fireEvent.click(await screen.findByRole("menuitemradio", { name: "Low" }));
  expect(calls.changeChoice).toHaveBeenCalledWith(view.meta.id, { model: SAMPLE_META.model, thoughtLevel: "low", trust: SAMPLE_META.trust });
});

it("shows the level the agent runs on when the model lacks the picked one", async () => {
  const view = { ...SAMPLE_THREAD, meta: { ...SAMPLE_META, thoughtLevel: "high", levelFallback: { runsOn: "Medium" } } };
  render(<App api={api(view)} initial={{ kind: "thread", id: view.meta.id }} />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Model, effort and permissions" }).textContent).toContain("Medium instead of High"));
});

it("drops a remembered level the provider no longer offers", () => {
  rememberLevel("claude", "max");
  expect(offeredLevel(SAMPLE_CHOICES[0]!, lastLevels())).toBeNull();
  localStorage.setItem("harness.reasoning", "[broken");
  expect(lastLevels()).toEqual({});
});
