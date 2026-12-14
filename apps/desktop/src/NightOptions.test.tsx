import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NightOptions } from "./pages/NightOptions";

afterEach(cleanup);

it("preserves the task when adding a night deadline and stays hidden in ordinary chat", () => {
  const update = vi.fn();
  const { rerender } = render(<NightOptions text="Explain /night" update={update} />);
  expect(screen.queryByLabelText("Night stop time")).toBeNull();
  rerender(<NightOptions text="Jag går och lägger mig. Testa allt." update={update} />);
  fireEvent.change(screen.getByLabelText("Night stop time"), { target: { value: "08:00" } });
  expect(update).toHaveBeenCalledWith("/night until 08:00 Testa allt.");
});
