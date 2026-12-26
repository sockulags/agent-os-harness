import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { App } from "./App";
import { api } from "./fixtures/threadApi";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it.each([
  ["gemini", "", "explore", /Gemini is no longer available/, "Use Claude"],
  ["claude", "retired", "work", /retired is no longer offered/, "Use provider default"],
] as const)("recovers a saved %s %s %s choice without silently changing it", async (provider, model, mode, reason, action) => {
  localStorage.setItem("harness.new.draft", JSON.stringify({ provider, message: "Behåll mitt uppdrag", files: [], models: { [provider]: model }, mode, trust: mode === "explore" ? "full" : "ask", project: null }));
  const calls = api();
  render(<App api={calls} restore />);
  await screen.findByRole("button", { name: /^Model, effort and permissions:/ });
  const start = screen.getByRole("button", { name: "Start thread" });
  expect(start.hasAttribute("disabled")).toBe(true);
  expect(screen.getByText(reason)).toBeTruthy();
  fireEvent.submit(screen.getByRole("form", { name: "New thread" }));
  expect(calls.startThread).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: action }));
  expect(calls.startThread).not.toHaveBeenCalled();
  fireEvent.click(start);
  expect(calls.startThread).toHaveBeenCalledWith("claude", null, "Behåll mitt uppdrag", {
    model: null, thoughtLevel: null, trust: "ask",
  });
});
