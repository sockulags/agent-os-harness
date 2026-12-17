import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { App } from "./App";
import { SAMPLE_MEDIA_THREAD } from "./fixtures/sample-media";
import { SAMPLE_META } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";

afterEach(() => { cleanup(); localStorage.clear(); });

it("leaves arrow keys with the composer while a reference picture stays open", async () => {
  render(<App api={api(SAMPLE_MEDIA_THREAD)} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
  const group = (await screen.findAllByText("· 32 images"))[0]!.closest("[data-kind=media]") as HTMLElement;
  fireEvent.click(within(group).getAllByRole("button").find(button => button.title.endsWith(".png"))!);
  const viewer = within(screen.getByRole("dialog", { name: "Image viewer" }));
  const input = screen.getByLabelText("Message") as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: "Keep the first image" } });
  input.focus();
  input.setSelectionRange(1, 1);
  fireEvent.keyDown(input, { key: "ArrowRight" });
  expect(document.activeElement).toBe(input);
  expect(viewer.getByText("1 / 32")).toBeTruthy();
  fireEvent.keyDown(viewer.getByRole("button", { name: "Maximize" }), { key: "ArrowRight" });
  expect(viewer.getByText("2 / 32")).toBeTruthy();
});
