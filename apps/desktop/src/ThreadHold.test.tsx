import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ThreadHold } from "./components/thread-hold";

afterEach(cleanup);

it("waits for workers and resumes only with an explicit instruction", () => {
  const resume = vi.fn(async () => undefined);
  const { rerender } = render(<ThreadHold id="thread" stopping onResume={resume} />);
  expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
  rerender(<ThreadHold id="thread" stopping={false} onResume={resume} />);
  fireEvent.change(screen.getByLabelText("Resume instructions"), { target: { value: "Keep my refactor" } });
  expect(resume).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  expect(resume).toHaveBeenCalledWith("thread", "Keep my refactor");
});

it("asks before undo, names affected files and keeps the pause when a file moved", async () => {
  const undo = vi.fn(async () => { throw new Error("File changed."); });
  const resume = vi.fn(async () => undefined);
  render(<ThreadHold id="thread" stopping={false} onResume={resume} onUndoBuilder={undo} undoBuilder="w1" files={["src/main.rs"]} />);
  fireEvent.click(screen.getByRole("button", { name: /Undo w1/ }));
  expect(screen.getByText("src/main.rs")).toBeTruthy();
  expect(undo).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Undo edit" }));
  expect(await screen.findByText("File changed.")).toBeTruthy();
  expect(undo).toHaveBeenCalledWith("thread", "w1");
  expect(resume).not.toHaveBeenCalled();
});

it("keeps a reserve until its removal is explicit", () => {
  const resume = vi.fn(async () => undefined);
  render(<ThreadHold id="thread" reserve={20} stopping={false} onResume={resume} />);
  fireEvent.click(screen.getByLabelText("Also use the last 20% that is kept back"));
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  expect(resume).toHaveBeenCalledWith("thread", "", 20);
});

it("keeps skipped prerequisites and dependents together but allows independent work", () => {
  const resume = vi.fn(async () => undefined);
  const graph = ["Build", "Test", "Docs"].map((text, index) => ({
    task: { id: text, text, dependsOn: index === 1 ? ["Build"] : [], status: null },
    status: "pending", retry: false, waiting: [], owner: null,
  }));
  render(<ThreadHold id="thread" view={{ graph, plan: [] }} stopping={false} onResume={resume} />);
  fireEvent.click(screen.getByText("Resume 3 of 3 tasks"));
  fireEvent.click(screen.getByLabelText("Build"));
  expect(screen.getByText("Resume 1 of 3 tasks")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Docs"));
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  expect(resume).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Test"));
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  expect(resume).toHaveBeenCalledWith("thread", expect.stringContaining("Leave these paused"), undefined, [graph[2]!.task]);
});

it("restores a held step without graph metadata after the other step finishes", () => {
  const resume = vi.fn(async () => undefined);
  const heldTasks = [{ id: "step:2", text: "Docs", status: null, dependsOn: [] }];
  const run = { heldTasks };
  render(<ThreadHold id="thread" view={{ run, plan: [
    { text: "Build", status: "completed" }, { text: "Docs", status: "pending" },
  ] }} stopping={false} onResume={resume} />);
  fireEvent.click(screen.getByText("Resume 0 of 1 tasks"));
  expect((screen.getByLabelText("Docs") as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByLabelText("Docs"));
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  expect(resume).toHaveBeenCalledWith("thread", "");
});
