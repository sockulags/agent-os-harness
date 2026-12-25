import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SAMPLE_THREAD } from "./fixtures/sample-thread";
import { WaitingMessages } from "./pages/WaitingMessages";

afterEach(cleanup);

function setup(fail = false) {
  const attachment = { path: "proof.png", bytes: 42, kind: "image" as const };
  const items = [{ text: "Check the last change", attachments: [attachment] }];
  const dismiss = vi.fn(async () => { if (fail) throw new Error("Owned by another window"); });
  const takeBack = vi.fn();
  const restore = vi.fn();
  const steer = vi.fn();
  render(<WaitingMessages view={{ ...SAMPLE_THREAD, items: SAMPLE_THREAD.items.filter((item) => item.type !== "card"), queued: ["Then run tests"], uncertain: items }}
    held={false} pausing={false} onUnqueue={async () => null} onSteer={steer}
    dismiss={dismiss} takeBack={takeBack} restore={restore} />);
  return { items, dismiss, restore, steer, takeBack };
}

it("restores text and attachments without sending the next waiting request", async () => {
  const { items, dismiss, restore, steer, takeBack } = setup();
  fireEvent.click(screen.getByText("Send now"));
  fireEvent.click(screen.getByText("Edit first"));
  await waitFor(() => expect(dismiss).toHaveBeenCalledWith(SAMPLE_THREAD.meta.id, items, false));
  expect(restore).toHaveBeenCalledWith(items[0]!.attachments);
  expect(takeBack).toHaveBeenCalledWith([items[0]!.text]);
  expect(steer).not.toHaveBeenCalled();
});

it("warns when a stale edit cannot be applied and preserves the draft", async () => {
  const { restore, takeBack } = setup();
  fireEvent.click(screen.getByText("Edit"));
  expect((await screen.findByRole("alert")).textContent).toContain("waiting messages changed");
  expect(restore).not.toHaveBeenCalled();
  expect(takeBack).not.toHaveBeenCalled();
});

it("sends an unanswered message again without touching the draft", async () => {
  const { items, dismiss, restore, takeBack } = setup();
  fireEvent.click(screen.getByText("Send again"));
  await waitFor(() => expect(dismiss).toHaveBeenCalledWith(SAMPLE_THREAD.meta.id, items, true));
  expect(restore).not.toHaveBeenCalled();
  expect(takeBack).not.toHaveBeenCalled();
});

it("leaves the draft alone when dismissing a duplicate", async () => {
  const { dismiss, restore, takeBack } = setup();
  fireEvent.click(screen.getByText("Remove"));
  await waitFor(() => expect(dismiss).toHaveBeenCalledOnce());
  expect(restore).not.toHaveBeenCalled();
  expect(takeBack).not.toHaveBeenCalled();
});

it("keeps the existing draft intact when delivery resolution is refused", async () => {
  const { restore, takeBack } = setup(true);
  fireEvent.click(screen.getByText("Edit first"));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(restore).not.toHaveBeenCalled();
  expect(takeBack).not.toHaveBeenCalled();
});
