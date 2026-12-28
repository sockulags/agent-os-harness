import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { api } from "./fixtures/threadApi";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import type { ThreadView } from "./contracts/ThreadView";

afterEach(cleanup);

// Without the sample's open question, which would come before the work.
const QUIET = { ...SAMPLE_THREAD, items: SAMPLE_THREAD.items.filter((item) => item.type !== "card") };
const thread = { kind: "thread", id: SAMPLE_META.id } as const;

it("shows work between main turns and keeps composing available until helpers finish", async () => {
  const view: ThreadView = {
    ...QUIET,
    turnRunning: false,
    workers: [],
    subagents: [
      { id: "one", title: "Read issues", status: "inProgress" },
      { id: "two", title: "Check labels", status: "pending" },
      { id: "three", title: "Old task", status: "stopped" },
    ],
  };
  const pauseThread = vi.fn(async () => {});
  render(<App api={api(view, { pauseThread })} initial={thread} />);
  expect((await screen.findByLabelText("Working")).textContent).toContain("2 background agents");
  expect(screen.getByPlaceholderText("Write a message")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /^Model:/ }));
  const codex = await screen.findByRole("group", { name: "Codex" });
  expect(within(codex).getByRole("menuitemradio", { name: "gpt-5.5" }).getAttribute("aria-disabled")).toBe("true");
});

it.each([
  [["Start the dev server"], "Running· 1 background command"],
  [["Start the dev server", "Watch the build"], "Running· 2 background commands"],
])("counts background commands without showing their contents: %j", async (titles, text) => {
  const subagents = titles.map((title, index) => ({ id: `task:${index}`, title, status: "inProgress" as const }));
  render(<App api={api({ ...QUIET, turnRunning: false, workers: [], subagents })} initial={thread} />);
  expect((await screen.findByLabelText("Working")).textContent).toBe(text);
  expect(screen.queryByLabelText("Helpers")).toBeNull();
  expect(screen.queryByText(/0 of \d+ steps? done/)).toBeNull();
});

it("counts agents and commands apart", async () => {
  const subagents = [
    { id: "one", title: "Read issues", status: "inProgress" as const },
    { id: "task:b1", title: "Start the dev server", status: "inProgress" as const },
  ];
  render(<App api={api({ ...QUIET, turnRunning: false, workers: [], subagents })} initial={thread} />);
  expect((await screen.findByLabelText("Working")).textContent).toBe("Working· 1 background agent · 1 background command");
});

it("removes background activity when helpers have completed, stopped or failed", async () => {
  const view: ThreadView = {
    ...QUIET,
    turnRunning: false,
    workers: [],
    subagents: [
      { id: "one", title: "Read issues", status: "completed" },
      { id: "two", title: "Check labels", status: "failed" },
      { id: "three", title: "Old task", status: "stopped" },
    ],
  };
  render(<App api={api(view)} initial={thread} />);
  await screen.findByPlaceholderText(/Which cases are still untested\?.*Tab/);
  expect(screen.queryByLabelText("Working")).toBeNull();
});
