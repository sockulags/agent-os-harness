import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Api } from "./api";
import { App } from "./App";
import { SAMPLE_SETTINGS, SAMPLE_SOURCE } from "./fixtures/sample-settings";
import { SAMPLE_CHOICES } from "./fixtures/sample-thread";
import { previewApi } from "./preview";

function api(overrides: Partial<Api> = {}): Api {
  return {
    ...previewApi,
    windowShell: async () => ({ glass: false, customFrame: false }),
    renameThread: async () => undefined,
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
    agentOsSource: vi.fn(async () => SAMPLE_SOURCE),
    fetchAgentOs: vi.fn(async () => ({ ...SAMPLE_SOURCE, commit: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678" })),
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

  it("shows the Agent OS version with its commit, switches it and fetches the newest", async () => {
    const chosen = { ...SAMPLE_SOURCE, ref: "v0.19.1" };
    const calls = api({
      agentOsSource: vi.fn().mockResolvedValueOnce(SAMPLE_SOURCE).mockResolvedValue(chosen),
      fetchAgentOs: vi.fn(async () => ({ ...chosen, commit: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678" })),
    });
    render(<App api={calls} initial={settings} />);

    const panel = await screen.findByRole("region", { name: "Agent OS version" });
    await within(panel).findByText("8d1e5b7a90c4");
    expect(within(panel).queryByRole("button", { name: "Use this version" })).toBeNull();
    fireEvent.change(within(panel).getByLabelText("Version"), { target: { value: "v0.19.1" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Use this version" }));
    expect(calls.changeSetting).toHaveBeenCalledWith("agentOs.ref", '"v0.19.1"', "Chosen on the settings page");
    await waitFor(() => expect(calls.settingsPage).toHaveBeenCalledTimes(2));

    fireEvent.click(await within(panel).findByRole("button", { name: "Fetch newest" }));
    expect(calls.fetchAgentOs).toHaveBeenCalledWith(false);
    expect(await within(panel).findByText("a1b2c3d4e5f6")).toBeTruthy();
  });

  const main = {
    ...SAMPLE_SOURCE, ref: "main", officialRepo: true, mainActive: true,
    repo: "https://github.com/sockulags/agent-os.git", folder: "plugins/agent-os-work",
    commit: "09fd7d2801c59cf64a1c4367415dc1e7b5655511",
  };

  it.each(["path", "unset"] as const)("installs main from a %s source and refreshes the composer", async kind => {
    const calls = api({
      agentOsSource: async () => ({ ...SAMPLE_SOURCE, kind, folder: "C:/code/beta", refs: [], commit: null }),
      fetchAgentOs: vi.fn(async () => main),
      playbookCommands: vi.fn(async () => []),
    });
    render(<App api={calls} initial={settings} />);
    const panel = within(await screen.findByRole("region", { name: "Agent OS version" }));
    const button = await panel.findByRole("button", { name: "Use latest main" });
    if (kind === "path") expect(panel.getByText("C:/code/beta").closest("p")?.textContent).toContain("read as it is");
    expect(calls.fetchAgentOs).not.toHaveBeenCalled();
    const previous = vi.mocked(calls.playbookCommands).mock.calls.length;
    fireEvent.click(button);
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(calls.fetchAgentOs).toHaveBeenCalledWith(true);
    expect(calls.changeSetting).not.toHaveBeenCalled();
    expect(await panel.findByText("09fd7d2801c5")).toBeTruthy();
    expect((panel.getByLabelText("Version") as HTMLSelectElement).value).toBe("main");
    expect(panel.getByRole("status").textContent).toContain("ready");
    expect(calls.settingsPage).toHaveBeenCalledTimes(2);
    expect(vi.mocked(calls.playbookCommands).mock.calls.length).toBeGreaterThan(previous);
    fireEvent.click(panel.getByRole("button", { name: "Fetch newest" }));
    expect(await panel.findByText("Already up to date.")).toBeTruthy();
    expect(calls.fetchAgentOs).toHaveBeenLastCalledWith(false);
  });

  it("switches the plugin folder too when main is picked from an old official beta", async () => {
    const calls = api({
      agentOsSource: async () => ({ ...SAMPLE_SOURCE, officialRepo: true }),
      fetchAgentOs: vi.fn(async () => main),
    });
    render(<App api={calls} initial={settings} />);
    const panel = within(await screen.findByRole("region", { name: "Agent OS version" }));
    fireEvent.change(await panel.findByLabelText("Version"), { target: { value: "main" } });
    expect(panel.queryByRole("button", { name: "Use this version" })).toBeNull();
    expect(panel.queryByRole("button", { name: "Fetch newest" })).toBeNull();
    fireEvent.click(panel.getByRole("button", { name: "Use latest main" }));
    expect(await panel.findByText("09fd7d2801c5")).toBeTruthy();
    expect(calls.fetchAgentOs).toHaveBeenCalledWith(true);
    expect(calls.changeSetting).not.toHaveBeenCalled();
  });

  it("keeps a custom checkout visible after a failed download and allows retry", async () => {
    const calls = api({ fetchAgentOs: vi.fn().mockRejectedValueOnce("Offline").mockResolvedValue(main) });
    render(<App api={calls} initial={settings} />);
    const panel = within(await screen.findByRole("region", { name: "Agent OS version" }));
    const button = await panel.findByRole("button", { name: "Use latest main" });
    fireEvent.click(button);
    expect((await panel.findByRole("alert")).textContent).toBe("Offline");
    expect(panel.getByText("8d1e5b7a90c4")).toBeTruthy();
    expect(calls.settingsPage).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    expect(await panel.findByText("09fd7d2801c5")).toBeTruthy();
    expect(panel.queryByRole("alert")).toBeNull();
  });
});

describe("providers page", () => {
  it("keeps the models and the reasoning level the pickers use, per provider", async () => {
    const calls = api();
    render(<App api={calls} initial={{ kind: "providers" }} />);

    const claude = await screen.findByRole("group", { name: "Models for Claude" });
    expect(within(claude).getByRole("checkbox", { name: "Sonnet 5.5" }).getAttribute("aria-checked")).toBe("true");
    expect(within(claude).getByRole("checkbox", { name: "Haiku 5.5" }).getAttribute("aria-checked")).toBe("false");
    fireEvent.click(within(claude).getByRole("checkbox", { name: "Sonnet 5.5" }));
    expect(calls.changeSetting).toHaveBeenCalledWith("pickers.claude.models", '["default"]', "Picked on the Providers page");

    const reasoning = screen.getAllByRole("radiogroup", { name: "Reasoning" })[0] as HTMLElement;
    expect(within(reasoning).getByRole("radio", { name: "Default (Medium)" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(reasoning).getByRole("radio", { name: "High" }));
    expect(calls.changeSetting).toHaveBeenCalledWith("pickers.claude.reasoning", '"high"', "Picked on the Providers page");
  });

  it("shows one Default when the agent offers a level called Default itself", async () => {
    const claude = { ...SAMPLE_CHOICES[0]!, thoughtLevels: [{ id: "default", name: "Default" }, { id: "high", name: "High" }], defaultThoughtLevel: "default" };
    const calls = api({ mainAgents: async () => [claude] });
    render(<App api={calls} initial={{ kind: "providers" }} />);

    const reasoning = (await screen.findAllByRole("radiogroup", { name: "Reasoning" }))[0] as HTMLElement;
    expect(within(reasoning).getAllByRole("radio").map((radio) => radio.textContent)).toEqual(["Default", "High"]);
    expect(within(reasoning).getByRole("radio", { name: "Default" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(reasoning).getByRole("radio", { name: "High" }));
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
