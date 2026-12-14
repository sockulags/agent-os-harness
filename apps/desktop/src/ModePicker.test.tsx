import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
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
