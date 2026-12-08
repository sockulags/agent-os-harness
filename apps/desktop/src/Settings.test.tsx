import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Api } from "./api";
import { App } from "./App";
import { SAMPLE_SETTINGS } from "./fixtures/sample-settings";
import { previewApi } from "./preview";

function api(overrides: Partial<Api> = {}): Api {
  return {
    ...previewApi,
    listThreads: async () => [],
    settingsPage: vi.fn(async () => SAMPLE_SETTINGS),
    changeSetting: vi.fn(async () => undefined),
    undoSettingChange: vi.fn(async () => undefined),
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
});
