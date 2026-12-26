import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { App } from "./App";
import { SAMPLE_CHOICES, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";
import type { MainAgentChoice } from "./contracts/MainAgentChoice";
import { ModelChoices } from "./pages/AgentPicker";
import { SetupMenu } from "./pages/SetupMenu";

afterEach(() => { cleanup(); localStorage.clear(); });

const menu = (agents: MainAgentChoice[], onPick: (provider: string, model: string) => void) => {
  const chosen = agents[0]!;
  render(<SetupMenu provider={chosen.provider} choice={chosen} level={null} trust="standard" onLevel={vi.fn()} onTrust={vi.fn()}><ModelChoices agents={agents} chosen={chosen} model="" onPick={onPick} /></SetupMenu>);
};

it("says why an installed provider cannot lead a thread", async () => {
  const codex = { ...SAMPLE_CHOICES[1]!, available: false, reason: "it may change files without asking, and the last test found no way for Harness to stop that" };
  const calls = api(SAMPLE_THREAD, { mainAgents: async () => [codex, SAMPLE_CHOICES[2]!] });
  render(<App api={calls} />);

  fireEvent.click(await screen.findByRole("button", { name: /^Model, effort and permissions:/ }));
  const group = await screen.findByRole("group", { name: "Codex" });
  expect(within(group).getByText(/Not available: it may change files without asking/)).toBeTruthy();
  expect(within(group).queryByRole("menuitemradio")).toBeNull();
  expect(screen.getByText(/Codex cannot lead a thread yet: it may change files without asking/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hi" } });
  expect((screen.getByRole("button", { name: "Start thread" }) as HTMLButtonElement).disabled).toBe(true);
});

it("picks provider and model in one press, and marks only the chosen one", async () => {
  const onPick = vi.fn();
  menu(SAMPLE_CHOICES.slice(0, 2), onPick);
  fireEvent.click(screen.getByRole("button", { name: /^Model, effort and permissions:/ }));
  const codex = await screen.findByRole("group", { name: "Codex" });
  expect(within(codex).queryByRole("menuitemradio", { checked: true })).toBeNull();
  expect(screen.getByRole("menuitemradio", { name: "Opus 5.5" }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(screen.getByRole("menuitemradio", { name: "gpt-5.5" }));
  expect(onPick).toHaveBeenCalledExactlyOnceWith("codex", "gpt-5.5");
  // It stays, so that effort and permissions can be picked too.
  expect(screen.getByRole("menu")).toBeTruthy();
});

it("still offers the provider's default when it is not among the kept models", async () => {
  const claude = { ...SAMPLE_CHOICES[0]!, models: [{ id: "sonnet", name: "Sonnet 5.5" }] };
  menu([claude], vi.fn());
  fireEvent.click(screen.getByRole("button", { name: /^Model, effort and permissions:/ }));
  expect((await screen.findByRole("menuitemradio", { name: "Default (Opus 5.5)" })).getAttribute("aria-checked")).toBe("true");
});
