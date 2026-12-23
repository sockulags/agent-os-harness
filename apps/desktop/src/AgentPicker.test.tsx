import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { App } from "./App";
import { SAMPLE_CHOICES, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";
import { AgentPicker } from "./pages/AgentPicker";

afterEach(() => { cleanup(); localStorage.clear(); });

it("says why an installed provider cannot lead a thread", async () => {
  const codex = { ...SAMPLE_CHOICES[1]!, available: false, reason: "it may change files without asking, and the last test found no way for Harness to stop that" };
  const calls = api(SAMPLE_THREAD, { mainAgents: async () => [codex, SAMPLE_CHOICES[2]!] });
  render(<App api={calls} />);

  fireEvent.click(await screen.findByRole("button", { name: "Model" }));
  const group = await screen.findByRole("group", { name: "Codex" });
  expect(within(group).getByText(/Not available: it may change files without asking/)).toBeTruthy();
  expect(within(group).queryByRole("menuitemradio")).toBeNull();
  expect(screen.getByText(/Codex cannot lead a thread yet: it may change files without asking/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hi" } });
  expect((screen.getByRole("button", { name: "Start thread" }) as HTMLButtonElement).disabled).toBe(true);
});

it("picks provider and model in one press, and marks only the chosen one", async () => {
  const onPick = vi.fn();
  render(<AgentPicker agents={SAMPLE_CHOICES.slice(0, 2)} chosen={SAMPLE_CHOICES[0]!} model="" onPick={onPick} />);
  fireEvent.click(screen.getByRole("button", { name: "Model" }));
  await screen.findByRole("group", { name: "Codex" });
  expect(screen.getAllByRole("menuitemradio", { checked: true }).map((row) => row.textContent)).toEqual(["Opus 5.5"]);
  fireEvent.click(screen.getByRole("menuitemradio", { name: "gpt-5.5" }));
  expect(onPick).toHaveBeenCalledExactlyOnceWith("codex", "gpt-5.5");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
});

it("still offers the provider's default when it is not among the kept models", async () => {
  const claude = { ...SAMPLE_CHOICES[0]!, models: [{ id: "sonnet", name: "Sonnet 5.5" }] };
  render(<AgentPicker agents={[claude]} chosen={claude} model="" onPick={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Model" }));
  expect((await screen.findByRole("menuitemradio", { name: "Default (Opus 5.5)" })).getAttribute("aria-checked")).toBe("true");
});
