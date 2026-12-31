import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { LargeSpeech } from "@/contracts/LargeSpeech";
import type { LargeSpeechStep } from "@/contracts/LargeSpeechStep";
import { largeSpeech } from "./large";
import { LargeSpeechInstall } from "./LargeSpeechInstall";

afterEach(cleanup);

it("installs once, goes on with the settings closed and can be tried again", async () => {
  let state: LargeSpeech = "missing";
  let tell: (step: LargeSpeechStep) => void = () => undefined;
  let end: { done(): void; fail(error: Error): void } | undefined;
  const fetch = vi.fn((on: typeof tell) => {
    tell = on;
    return new Promise<void>((done, fail) => { end = { done, fail }; });
  });
  const large = largeSpeech(async () => state, fetch);
  const first = render(<LargeSpeechInstall large={large} />);
  fireEvent.click(await screen.findByRole("button", { name: "Install" }));
  act(() => tell({ kind: "engine", percent: 40 }));
  expect(screen.getByRole("status").textContent).toContain("40% of 655 MB");
  first.unmount();
  void large.install();
  expect(fetch).toHaveBeenCalledOnce();

  render(<LargeSpeechInstall large={large} />);
  act(() => tell({ kind: "model", percent: 7 }));
  expect(screen.getByRole("status").textContent).toContain("7% of 3.1 GB");
  await act(async () => end?.fail(new Error("No connection")));
  expect(screen.getByRole("alert").textContent).toContain("No connection");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  state = "installed";
  await act(async () => end?.done());
  expect(screen.getByText(/is installed/)).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("offers no download without an Nvidia graphics card", async () => {
  render(<LargeSpeechInstall large={largeSpeech(async () => "unsupported", vi.fn())} />);
  expect(await screen.findByText(/Choose KB-Whisper small/)).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});
