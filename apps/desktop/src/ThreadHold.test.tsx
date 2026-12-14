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
  fireEvent.click(screen.getByLabelText("Remove the 20% quota reserve"));
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  expect(resume).toHaveBeenCalledWith("thread", "", 20);
});
