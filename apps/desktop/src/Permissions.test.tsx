import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import type { Api } from "./api";
import { SAMPLE_SETTINGS } from "./fixtures/sample-settings";
import { previewApi } from "./preview";

afterEach(cleanup);

function open(overrides: Partial<Api>) {
  const api: Api = {
    ...previewApi,
    windowShell: async () => ({ glass: false, customFrame: false }),
    listThreads: async () => [],
    settingsPage: async () => SAMPLE_SETTINGS,
    ...overrides,
  };
  render(<App api={api} initial={{ kind: "permissions" }} />);
}

function radio(group: string, name: string) {
  return within(screen.getByRole("radiogroup", { name: group })).getByRole<HTMLInputElement>("radio", { name });
}

it("saves just one category, reloads the selection and restores its inherited value", async () => {
  const page = structuredClone(SAMPLE_SETTINGS);
  const changeSetting = vi.fn(async (_key: string, value: string) => {
    const row = page.commandPermissions.find((item) => item.category === "githubIssues")!;
    row.selected = value === "allow" ? "allow" : null;
  });
  open({ settingsPage: async () => structuredClone(page), changeSetting });
  expect(await screen.findAllByRole("radiogroup")).toHaveLength(12);
  expect(radio("Change GitHub issues", "Ask").checked).toBe(true);
  expect(radio("Push", "Allow").checked).toBe(true);
  fireEvent.click(radio("Change GitHub issues", "Allow"));
  const reset = await screen.findByRole("button", { name: "Restore default for Change GitHub issues" });
  expect(changeSetting).toHaveBeenCalledWith("gate.permissions.githubIssues", "allow", expect.any(String));
  expect(radio("Change GitHub issues", "Allow").checked).toBe(true);
  expect(radio("Delete", "Ask").checked).toBe(true);
  fireEvent.click(reset);
  await waitFor(() => expect(radio("Change GitHub issues", "Ask").checked).toBe(true));
  expect(changeSetting).toHaveBeenLastCalledWith("gate.permissions.githubIssues", "null", expect.any(String));
  expect(reset.isConnected).toBe(false);
});

it("respects locked and mixed settings and keeps the previous choice if saving fails", async () => {
  const page = structuredClone(SAMPLE_SETTINGS);
  page.commandPermissions.find((item) => item.category === "deploy")!.locked = true;
  page.commandPermissions.find((item) => item.category === "merge")!.inherited = null;
  const changeSetting = vi.fn(async () => { throw new Error("Cannot save this setting"); });
  open({ settingsPage: async () => page, changeSetting });
  await screen.findByRole("radiogroup", { name: "Deploy" });
  expect(radio("Deploy", "Allow").disabled).toBe(true);
  expect(screen.getByText(/Your own rules decide by command/)).toBeTruthy();
  expect(radio("Merge", "Ask").checked).toBe(false);
  fireEvent.click(radio("Force push", "Refuse"));
  expect((await screen.findByRole("alert")).textContent).toContain("Cannot save this setting");
  expect(radio("Force push", "Ask").checked).toBe(true);
  expect(changeSetting).toHaveBeenCalledTimes(1);
});
