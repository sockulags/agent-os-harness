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

  it("groups the settings by section, marks defaults, and leaves out locked keys and the pickers (spec 67)", async () => {
    render(<App api={api()} initial={settings} />);

    const workers = await screen.findByRole("region", { name: "Workers" });
    const row = (key: string) => screen.getByRole("listitem", { name: key });
    expect(within(workers).getByText("Max parallel")).toBeTruthy();
    expect(row("workers.maxParallel").textContent).toContain("3");
    expect(row("workers.maxParallel").textContent).toContain("without restarting");
    expect(within(row("workers.waitSeconds")).getByTitle("Default")).toBeTruthy();
    // Locked keys cannot be changed, so they are not listed.
    expect(screen.queryByRole("listitem", { name: "mcp.port" })).toBeNull();
    expect(screen.queryByRole("listitem", { name: "agentOs.path" })).toBeNull();
    expect(screen.queryByText(SAMPLE_SETTINGS.globalFile)).toBeNull();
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

  it("edits a setting in place and saves on Enter", async () => {
    const calls = api();
    render(<App api={calls} initial={settings} />);

    fireEvent.click(await screen.findByRole("button", { name: "Edit roles.builder.provider" }));
    const input = screen.getByLabelText("Value of roles.builder.provider") as HTMLInputElement;
    expect(input.value).toBe("codex");
    fireEvent.change(input, { target: { value: "claude" } });
    fireEvent.submit(input);
    expect(calls.changeSetting).toHaveBeenCalledWith("roles.builder.provider", "claude", "Changed in settings");
  });

  it("shows why a change was refused in its row and keeps what was typed", async () => {
    const calls = api({
      changeSetting: vi.fn(async () => {
        throw new Error("`workers.maxParallel` cannot be \"many\"");
      }),
    });
    render(<App api={calls} initial={settings} />);

    fireEvent.click(await screen.findByRole("button", { name: "Edit workers.maxParallel" }));
    const input = screen.getByLabelText("Value of workers.maxParallel");
    fireEvent.change(input, { target: { value: "many" } });
    fireEvent.submit(input);
    const row = screen.getByRole("listitem", { name: "workers.maxParallel" });
    expect((await within(row).findByRole("alert")).textContent).toContain("cannot be");
    expect((screen.getByLabelText("Value of workers.maxParallel") as HTMLInputElement).value).toBe("many");
  });

});

describe("providers page", () => {
  it("keeps the models and the reasoning level the pickers use, per provider", async () => {
    const calls = api();
    render(<App api={calls} initial={{ kind: "providers" }} />);

    const region = await screen.findByRole("region", { name: "Claude" });
    expect(within(region).queryByRole("group", { name: "Models for Claude" })).toBeNull();
    fireEvent.click(await within(region).findByRole("button", { name: /Models and reasoning/ }));
    const claude = within(region).getByRole("group", { name: "Models for Claude" });
    expect((within(claude).getByRole("checkbox", { name: "Sonnet 5.5" }) as HTMLInputElement).checked).toBe(true);
    expect((within(claude).getByRole("checkbox", { name: "Haiku 5.5" }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(within(claude).getByRole("checkbox", { name: "Sonnet 5.5" }));
    expect(calls.changeSetting).toHaveBeenCalledWith("pickers.claude.models", '["default"]', "Picked on the Providers page");

    const reasoning = within(region).getByRole("combobox", { name: "Reasoning" }) as HTMLSelectElement;
    expect(reasoning.selectedOptions[0]?.textContent).toBe("Default (Medium)");
    fireEvent.change(reasoning, { target: { value: "high" } });
    expect(calls.changeSetting).toHaveBeenCalledWith("pickers.claude.reasoning", '"high"', "Picked on the Providers page");
  });

  it("shows one Default when the agent offers a level called Default itself", async () => {
    const claude = { ...SAMPLE_CHOICES[0]!, thoughtLevels: [{ id: "default", name: "Default" }, { id: "high", name: "High" }], defaultThoughtLevel: "default" };
    const calls = api({ mainAgents: async () => [claude] });
    render(<App api={calls} initial={{ kind: "providers" }} />);

    const region = await screen.findByRole("region", { name: "Claude" });
    fireEvent.click(await within(region).findByRole("button", { name: /Models and reasoning/ }));
    const reasoning = within(region).getByRole("combobox", { name: "Reasoning" }) as HTMLSelectElement;
    expect([...reasoning.options].map((option) => option.textContent)).toEqual(["Default", "High"]);
    expect(reasoning.selectedOptions[0]?.textContent).toBe("Default");
    fireEvent.change(reasoning, { target: { value: "high" } });
    expect(calls.changeSetting).toHaveBeenCalledWith("pickers.claude.reasoning", '"high"', "Picked on the Providers page");
  });
});

describe("preferences", () => {
  it("loads Lucas's preferences and saves his edit", async () => {
    const calls = api();
    render(<App api={calls} initial={{ kind: "preferences" }} />);
    const box = (await screen.findByRole("textbox", { name: "Preferences" })) as HTMLTextAreaElement;
    await waitFor(() => expect(box.value).toBe("UI to Claude."));
    fireEvent.change(box, { target: { value: "UI to Claude. Backend to Codex." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(calls.savePreferences).toHaveBeenCalledWith("UI to Claude. Backend to Codex.");
  });
});
