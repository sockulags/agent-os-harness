import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Api } from "./api";
import { App } from "./App";
import { SAMPLE_SETTINGS, SAMPLE_SOURCE } from "./fixtures/sample-settings";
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
  it("lists the settings in use, marks defaults and locked keys, and names the files", async () => {
    render(<App api={api()} initial={settings} />);

    const values = await screen.findByRole("table", { name: "Settings in use" });
    const row = (key: string) => within(values).getByText(key).closest("tr") as HTMLElement;
    expect(row("workers.maxParallel").textContent).toContain("3");
    expect(row("workers.waitSeconds").textContent).toContain("default");
    expect(within(row("mcp.port")).getByText("locked")).toBeTruthy();
    expect(within(row("mcp.port")).queryByRole("button")).toBeNull();
    expect(screen.getByText(SAMPLE_SETTINGS.globalFile)).toBeTruthy();
  });

  it("shows the log newest first, with Undo only where it still applies", async () => {
    const calls = api();
    render(<App api={calls} initial={settings} />);

    const log = await screen.findByRole("table", { name: "Settings log" });
    const rows = within(log).getAllByRole("row").slice(1);
    expect(rows.map((row) => row.firstChild?.textContent)).toEqual(["3", "2", "1"]);
    expect(rows[2]?.textContent).toContain("thread t-20261208-0001");
    expect(rows[2]?.textContent).toContain("undone by 2");
    expect(within(log).getAllByRole("button")).toHaveLength(1);
    fireEvent.click(within(log).getByRole("button", { name: "Undo change 3" }));
    expect(calls.undoSettingChange).toHaveBeenCalledWith(3);
    await waitFor(() => expect(calls.settingsPage).toHaveBeenCalledTimes(2));
  });

  it("changes a setting with a reason, starting from Edit on its row", async () => {
    const calls = api();
    render(<App api={calls} initial={settings} />);

    fireEvent.click(await screen.findByRole("button", { name: "Edit roles.builder.provider" }));
    const form = screen.getByRole("form", { name: "Change a setting" });
    expect((within(form).getByLabelText("Value") as HTMLInputElement).value).toBe("codex");
    const change = within(form).getByRole("button", { name: "Change" }) as HTMLButtonElement;
    expect(change.disabled).toBe(true);
    fireEvent.change(within(form).getByLabelText("Value"), { target: { value: "claude" } });
    fireEvent.change(within(form).getByLabelText("Reason"), { target: { value: "trying Claude as builder" } });
    fireEvent.click(change);
    expect(calls.changeSetting).toHaveBeenCalledWith("roles.builder.provider", "claude", "trying Claude as builder");
  });

  it("shows why a change was refused and keeps what was typed", async () => {
    const calls = api({
      changeSetting: vi.fn(async () => {
        throw new Error("`workers.maxParallel` cannot be \"many\"");
      }),
    });
    render(<App api={calls} initial={settings} />);

    fireEvent.click(await screen.findByRole("button", { name: "Edit workers.maxParallel" }));
    const form = screen.getByRole("form", { name: "Change a setting" });
    fireEvent.change(within(form).getByLabelText("Value"), { target: { value: "many" } });
    fireEvent.change(within(form).getByLabelText("Reason"), { target: { value: "more" } });
    fireEvent.click(within(form).getByRole("button", { name: "Change" }));
    expect((await screen.findByRole("alert")).textContent).toContain("cannot be");
    expect((within(form).getByLabelText("Value") as HTMLInputElement).value).toBe("many");
  });

  it("shows the agent-os source with its commit, switches the version and fetches the newest", async () => {
    const calls = api();
    render(<App api={calls} initial={settings} />);

    const panel = await screen.findByRole("region", { name: "agent-os source" });
    await within(panel).findByText("8d1e5b7a90c4");
    expect(within(panel).getByText("agent/beta-skeleton", { selector: "dd" })).toBeTruthy();
    const use = within(panel).getByRole("button", { name: "Use this version" }) as HTMLButtonElement;
    expect(use.disabled).toBe(true);
    fireEvent.change(within(panel).getByLabelText("Version"), { target: { value: "v0.19.1" } });
    fireEvent.click(use);
    expect(calls.changeSetting).toHaveBeenCalledWith("agentOs.ref", '"v0.19.1"', "Chosen on the settings page");
    await waitFor(() => expect(calls.settingsPage).toHaveBeenCalledTimes(2));

    fireEvent.click(within(panel).getByRole("button", { name: "Fetch newest" }));
    expect(await within(panel).findByText("a1b2c3d4e5f6")).toBeTruthy();
  });

  it("says a local folder is read as it is", async () => {
    render(
      <App
        api={api({ agentOsSource: async () => ({ ...SAMPLE_SOURCE, kind: "path", folder: "C:/code/beta", refs: [] }) })}
        initial={settings}
      />,
    );

    const panel = await screen.findByRole("region", { name: "agent-os source" });
    expect((await within(panel).findByText("C:/code/beta")).closest("p")?.textContent).toContain("read as it is");
    expect(within(panel).queryByRole("button")).toBeNull();
  });
});

describe("providers page", () => {
  it("keeps the models and the reasoning level the pickers use, per provider", async () => {
    const calls = api();
    render(<App api={calls} initial={{ kind: "providers" }} />);

    const claude = await screen.findByRole("group", { name: "Models in the pickers for claude" });
    expect(within(claude).getByRole("checkbox", { name: "Sonnet 5.5" }).getAttribute("aria-checked")).toBe("true");
    expect(within(claude).getByRole("checkbox", { name: "Haiku 5.5" }).getAttribute("aria-checked")).toBe("false");
    fireEvent.click(within(claude).getByRole("checkbox", { name: "Sonnet 5.5" }));
    expect(calls.changeSetting).toHaveBeenCalledWith("pickers.claude.models", '["default"]', "Picked on the Providers page");

    const reasoning = screen.getAllByRole("radiogroup", { name: "Reasoning" })[0] as HTMLElement;
    expect(within(reasoning).getByRole("radio", { name: "Default (Medium)" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(reasoning).getByRole("radio", { name: "High" }));
    expect(calls.changeSetting).toHaveBeenCalledWith("pickers.claude.reasoning", '"high"', "Picked on the Providers page");
  });
});
