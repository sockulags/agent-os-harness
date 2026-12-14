import { useNightBrief } from "./pages/NightBrief";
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

function Composer({ text, send }: { text: string; send: (text: string, alternate: boolean) => void }) {
  const brief = useNightBrief(text, send);
  return <><button onClick={() => brief.submit()}>Send</button>{brief.dialog}</>;
}

it("requires a stopping condition and confirms the edited night request once", async () => {
  const send = vi.fn();
  render(<Composer text="/night until 08:00 Fix search" send={send} />);
  fireEvent.click(screen.getByText("Send"));
  expect(send).not.toHaveBeenCalled();
  const confirm = await screen.findByText("Approve assignment");
  fireEvent.click(confirm);
  expect(send).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Task"), { target: { value: "Check search" } });
  fireEvent.click(screen.getByText("Test results"));
  fireEvent.change(screen.getByLabelText("Keep quota (%)"), { target: { value: "15" } });
  fireEvent.click(confirm);
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith("/night until 08:00 --reserve=15%\nCheck search\nDeliverable: Test results", false);
});

it("cancels without submitting and leaves ordinary conversation direct", async () => {
  const send = vi.fn();
  const { rerender } = render(<Composer text="Nattarbete: Testa sökningen" send={send} />);
  fireEvent.click(screen.getByText("Send"));
  fireEvent.click(await screen.findByText("Cancel"));
  expect(send).not.toHaveBeenCalled();
  rerender(<Composer text="What is /night?" send={send} />);
  fireEvent.click(screen.getByText("Send"));
  expect(send).toHaveBeenCalledWith("What is /night?", false);
});
