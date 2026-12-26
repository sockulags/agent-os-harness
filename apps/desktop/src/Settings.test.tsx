import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Api } from "./api";
import { App } from "./App";
import { SAMPLE_SETTINGS } from "./fixtures/sample-settings";
import { SAMPLE_CHOICES } from "./fixtures/sample-thread";
import { previewApi } from "./preview";

function api(overrides: Partial<Api> = {}): Api {
  return {
    ...previewApi,
    windowShell: async () => ({ glass: false, customFrame: false }),
    renameThread: async () => undefined,
    markThread: async () => undefined,
    pinThread: async () => undefined,
    archiveThread: async () => undefined,
    stopThread: async () => undefined,
    openThreadFolder: async () => undefined,
    listThreads: async () => [],
    preferences: vi.fn(async () => "UI to Claude."),
    savePreferences: vi.fn(async () => undefined),
    settingsPage: vi.fn(async () => SAMPLE_SETTINGS),
    changeSetting: vi.fn(async () => undefined),
    undoSettingChange: vi.fn(async () => undefined),
    ...overrides,
  };
}

const settings = { kind: "settings" } as const;

afterEach(cleanup);

describe("settings page", () => {
  it("checks immediately, shows the installed version and waits for an explicit restart", async () => {
    const check = vi.fn(async () => "1.2.4");
    const restart = vi.fn(async () => undefined);
    render(<App api={api({ appVersion: async () => "1.2.3", checkForUpdates: check, restartToUpdate: restart })} initial={settings} />);
    const panel = within(await screen.findByRole("region", { name: "Harness updates" }));
    expect(await panel.findByText("1.2.3")).toBeTruthy();
    expect(check).not.toHaveBeenCalled();
    fireEvent.click(panel.getByRole("button", { name: "Check for updates" }));
    expect(check).toHaveBeenCalledTimes(1);
    expect(panel.getByRole("button", { name: "Checking…" }).hasAttribute("disabled")).toBe(true);
    expect(await panel.findByText("Harness 1.2.4 is ready to install.")).toBeTruthy();
    expect(restart).not.toHaveBeenCalled();
    fireEvent.click(panel.getByRole("button", { name: "Restart to update" }));
    expect(restart).toHaveBeenCalledOnce();
  });

  it("distinguishes a failed check from an up-to-date installation and allows retry", async () => {
    const check = vi.fn(async () => null).mockRejectedValueOnce(new Error("Offline"));
    render(<App api={api({ checkForUpdates: check })} initial={settings} />);
    const panel = within(await screen.findByRole("region", { name: "Harness updates" }));
    fireEvent.click(panel.getByRole("button", { name: "Check for updates" }));
    expect(await panel.findByText("Offline")).toBeTruthy();
    fireEvent.click(panel.getByRole("button", { name: "Check for updates" }));
    expect(await panel.findByText("Harness is up to date.")).toBeTruthy();
    expect(panel.queryByText("Offline")).toBeNull();
  });

  it("groups the settings by what they are for, and leaves out locked keys and the pickers (spec 67)", async () => {
    render(<App api={api()} initial={settings} />);

    const work = within(await screen.findByRole("region", { name: "How the work is done" }));
    const slots = within(work.getByRole("listitem", { name: "workers.maxParallel" }));
    expect((slots.getByRole("spinbutton", { name: "Workers at the same time" }) as HTMLInputElement).value).toBe("3");
    expect(work.getByRole("listitem", { name: "workers.maxParallel" }).textContent).toContain("Across all threads");
    expect(work.getByRole("listitem", { name: "roles.builder.provider" })).toBeTruthy();
    // Locked keys cannot be changed, so they are not listed. The patterns are under Permissions.
    for (const name of ["mcp.port", "agentOs.path", "gate.confirmPatterns"]) expect(screen.queryByRole("listitem", { name })).toBeNull();
    expect(screen.queryByText(SAMPLE_SETTINGS.globalFile)).toBeNull();
  });

  it("shows a technical value only once the user has changed it, and never hides an unknown key", async () => {
    render(<App api={api()} initial={settings} />);
    await screen.findByRole("region", { name: "How the work is done" });
    expect(screen.queryByRole("region", { name: "Technical values" })).toBeNull();
    cleanup();

    const values = [...SAMPLE_SETTINGS.values.map((value) => value.key === "workers.waitSeconds" ? { ...value, inFile: true } : value),
      { key: "threads.brandNew", value: "1", inFile: false, locked: false }];
    render(<App api={api({ settingsPage: async () => ({ ...SAMPLE_SETTINGS, values }) })} initial={settings} />);
    const technical = within(await screen.findByRole("region", { name: "Technical values" }));
    expect(technical.getAllByRole("listitem").map((row) => row.getAttribute("aria-label"))).toEqual(["threads.brandNew", "workers.waitSeconds"]);
    expect(technical.getByRole("button", { name: "Restore default for Wait for workers (seconds)" })).toBeTruthy();
    expect(technical.queryByRole("listitem", { name: "workers.keepWorktrees" })).toBeNull();
  });

  it("keeps the history folded away, newest first, with Undo only where it still applies", async () => {
    const calls = api();
    render(<App api={calls} initial={settings} />);

    fireEvent.click(await screen.findByText("History (3)"));
    const log = screen.getByRole("list", { name: "Settings log" });
    const rows = within(log).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[2]?.textContent).toContain("a thread");
    expect(rows[2]?.textContent).toContain("Undone");
    expect(within(log).getAllByRole("button")).toHaveLength(1);
    fireEvent.click(within(log).getByRole("button", { name: "Undo change 3" }));
    expect(calls.undoSettingChange).toHaveBeenCalledWith(3);
    await waitFor(() => expect(calls.settingsPage).toHaveBeenCalledTimes(2));
  });

  const control = (role: string, name: string) => screen.findByRole(role, { name, hidden: true });
  const row = (key: string) => within(screen.getByRole("listitem", { name: key, hidden: true }));

  it("offers known values in a picker, with words for leaving it unset", async () => {
    const calls = api();
    render(<App api={calls} initial={settings} />);
    const provider = await control("combobox", "Builder · Provider") as HTMLSelectElement;
    expect([...provider.options].map((option) => option.text)).toEqual(["Same as the main agent", "Claude", "Codex", "Gemini"]);
    expect(provider.value).toBe("codex");
    fireEvent.change(provider, { target: { value: "claude" } });
    await waitFor(() => expect(calls.changeSetting).toHaveBeenCalledWith("roles.builder.provider", '"claude"', "Changed in settings"));
    await waitFor(() => expect(calls.settingsPage).toHaveBeenCalledTimes(2));
    fireEvent.change(provider, { target: { value: "" } });
    expect(calls.changeSetting).toHaveBeenLastCalledWith("roles.builder.provider", "null", "Changed in settings");
  });

  it("keeps a saved value the core no longer offers", async () => {
    const values = SAMPLE_SETTINGS.values.map((value) => value.key === "roles.builder.model" ? { ...value, value: '"old"', inFile: true } : value);
    render(<App api={api({ settingsPage: async () => ({ ...SAMPLE_SETTINGS, values }) })} initial={settings} />);
    const model = await control("combobox", "Builder · Model") as HTMLSelectElement;
    expect(model.value).toBe("old");
    expect(model.selectedOptions[0]?.text).toBe("old (not available)");
  });

  it("switches at once and restores a default", async () => {
    const calls = api();
    render(<App api={calls} initial={settings} />);
    const toggle = await control("switch", "Approve the plan before anything is changed");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(calls.changeSetting).toHaveBeenCalledWith("gate.planFirst", "false", "Changed in settings");
    fireEvent.click(await control("button", "Restore default for Workers at the same time"));
    expect(calls.changeSetting).toHaveBeenLastCalledWith("workers.maxParallel", "null", "Changed in settings");
    expect(screen.queryByRole("button", { name: "Restore default for Approve the plan first", hidden: true })).toBeNull();
  });

  it("holds a number to its limits and saves it on Enter", async () => {
    const calls = api();
    render(<App api={calls} initial={settings} />);
    const percent = await control("spinbutton", "Start a fresh session when the conversation is this full (%)") as HTMLInputElement;
    expect([percent.min, percent.max]).toEqual(["0", "100"]);
    fireEvent.change(percent, { target: { value: "120" } });
    fireEvent.submit(percent);
    expect(row("threads.freshAtPercent").getByRole("alert", { hidden: true }).textContent).toBe("Enter a whole number from 0 to 100.");
    expect(calls.changeSetting).not.toHaveBeenCalled();
    fireEvent.change(percent, { target: { value: "90" } });
    fireEvent.submit(percent);
    expect(calls.changeSetting).toHaveBeenCalledWith("threads.freshAtPercent", "90", "Changed in settings");
    const slots = await control("spinbutton", "Workers at the same time");
    fireEvent.change(slots, { target: { value: "0" } });
    fireEvent.submit(slots);
    expect(row("workers.maxParallel").getByRole("alert", { hidden: true }).textContent).toBe("Enter a whole number, 1 or more.");
  });

  it("shows why the core refused a change and keeps what was typed until Escape", async () => {
    const calls = api({ changeSetting: vi.fn(async () => { throw new Error("`workers.maxParallel` is locked"); }) });
    render(<App api={calls} initial={settings} />);
    const slots = await control("spinbutton", "Workers at the same time") as HTMLInputElement;
    fireEvent.change(slots, { target: { value: "7" } });
    fireEvent.submit(slots);
    expect((await row("workers.maxParallel").findByRole("alert", { hidden: true })).textContent).toContain("is locked");
    expect(slots.value).toBe("7");
    fireEvent.keyDown(slots, { key: "Escape" });
    expect(slots.value).toBe("3");
    expect(row("workers.maxParallel").queryByRole("alert", { hidden: true })).toBeNull();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("keeps the order of the allowed providers and never removes the last one", async () => {
    const calls = api();
    render(<App api={calls} initial={settings} />);
    await control("group", "Allowed providers");
    const pick = (name: string) => fireEvent.click(row("roles.allowedProviders").getByRole("button", { name, hidden: true }));
    pick("Gemini");
    await waitFor(() => expect(calls.changeSetting).toHaveBeenLastCalledWith("roles.allowedProviders", '["claude","codex","gemini"]', "Changed in settings"));
    await waitFor(() => expect(calls.settingsPage).toHaveBeenCalledTimes(2));
    pick("Any provider");
    expect(calls.changeSetting).toHaveBeenLastCalledWith("roles.allowedProviders", "null", "Changed in settings");
    cleanup();

    const values = SAMPLE_SETTINGS.values.map((value) => value.key === "roles.allowedProviders" ? { ...value, value: '["claude"]' } : value);
    const last = api({ settingsPage: async () => ({ ...SAMPLE_SETTINGS, values }) });
    render(<App api={last} initial={settings} />);
    await control("group", "Allowed providers");
    pick("1. Claude");
    expect(last.changeSetting).not.toHaveBeenCalled();
  });

  it("edits a list line by line", async () => {
    const calls = api();
    render(<App api={calls} initial={{ kind: "permissions" }} />);
    fireEvent.click(await control("button", "Edit Ask me before"));
    const lines = await control("textbox", "Ask me before") as HTMLTextAreaElement;
    expect(lines.value).toBe("npm\\s+publish\\b\nterraform\\s+apply\\b");
    fireEvent.change(lines, { target: { value: "npm\\s+publish\\b\n\nmake deploy" } });
    fireEvent.submit(lines);
    expect(calls.changeSetting).toHaveBeenCalledWith("gate.confirmPatterns", JSON.stringify(["npm\\s+publish\\b", "make deploy"]), "Changed in settings");
  });

  it("falls back to plain text when the allowed values cannot be read", async () => {
    const calls = api({ settingFields: async () => { throw new Error("broken providers.json"); } });
    render(<App api={calls} initial={settings} />);
    fireEvent.click(await control("button", "Edit Builder · Provider"));
    const text = await control("textbox", "Builder · Provider") as HTMLTextAreaElement;
    expect(text.value).toBe("codex");
    fireEvent.change(text, { target: { value: "claude" } });
    fireEvent.submit(text);
    expect(calls.changeSetting).toHaveBeenCalledWith("roles.builder.provider", "claude", "Changed in settings");
  });
});

describe("providers page", () => {
  it("picks the models the composer shows, and leaves reasoning to the composer", async () => {
    const calls = api();
    render(<App api={calls} initial={{ kind: "providers" }} />);

    const region = await screen.findByRole("region", { name: "Claude" });
    const claude = await within(region).findByRole("group", { name: "Models for Claude" });
    expect(within(claude).getByRole("button", { name: "Sonnet 5.5" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(claude).getByRole("button", { name: "Haiku 5.5" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(within(claude).getByRole("button", { name: "Sonnet 5.5" }));
    expect(calls.changeSetting).toHaveBeenCalledWith("pickers.claude.models", '["default"]', "Picked on the Providers page");
    expect(within(region).queryByText(/Reasoning/)).toBeNull();
  });

  it("keeps the last model on", async () => {
    const claude = { ...SAMPLE_CHOICES[0]!, models: SAMPLE_CHOICES[0]!.allModels.slice(0, 1) };
    const calls = api({ mainAgents: async () => [claude] });
    render(<App api={calls} initial={{ kind: "providers" }} />);
    const models = await screen.findByRole("group", { name: "Models for Claude" });
    fireEvent.click(within(models).getByRole("button", { pressed: true }));
    expect(calls.changeSetting).not.toHaveBeenCalled();
  });
});

describe("preferences", () => {
  it("loads the user's preferences and saves their edit", async () => {
    const calls = api();
    render(<App api={calls} initial={settings} />);
    const box = (await screen.findByRole("textbox", { name: "Preferences" })) as HTMLTextAreaElement;
    await waitFor(() => expect(box.value).toBe("UI to Claude."));
    fireEvent.change(box, { target: { value: "UI to Claude. Backend to Codex." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(calls.savePreferences).toHaveBeenCalledWith("UI to Claude. Backend to Codex.");
  });
});
