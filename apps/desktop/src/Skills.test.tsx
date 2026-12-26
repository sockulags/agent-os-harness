import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { api } from "./fixtures/threadApi";
import { SAMPLE_META } from "./fixtures/sample-thread";
import type { SkillInfo } from "./contracts/SkillInfo";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const shared: SkillInfo = {
  name: "present",
  source: "Built-in",
  id: "global:present",
  description: "Draw a diagram",
  draft: false,
  versions: 2,
  enabled: true,
  github: null,
};
const draft: SkillInfo = {
  ...shared,
  name: "chart",
  source: "Draft",
  id: "draft:chart",
  draft: true,
  versions: 0,
  enabled: false,
};
const content = "---\nname: chart\ndescription: Draw a chart\n---\nUse bars";
const button = (name: string) => screen.findByRole("button", { name });

function mount(initial: "new" | "thread" | "skills", rows: SkillInfo[] = [shared, draft]) {
  const changeSkill = vi.fn(async () => {});
  const readSkill = vi.fn(async () => content);
  const skills = vi.fn(async () => rows);
  render(
    <App
      api={{ ...api(), skills, readSkill, changeSkill }}
      initial={initial === "thread" ? { kind: initial, id: SAMPLE_META.id } : { kind: initial }}
    />,
  );
  return { changeSkill, readSkill, skills };
}

it("offers active skills by prefix in a new chat and keeps the original slash command", async () => {
  mount("new");
  const field = await screen.findByRole("textbox", { name: "Message" });
  fireEvent.change(field, { target: { value: "/" } });
  expect(await screen.findByRole("option", { name: /present/ })).toBeTruthy();
  expect(screen.queryByRole("option", { name: /chart/ })).toBeNull();
  fireEvent.change(field, { target: { value: "/pre" } });
  fireEvent.keyDown(field, { key: "Tab" });
  expect((field as HTMLTextAreaElement).value).toBe("/present ");
});

it("opens a pending draft from chat and activates only what was reviewed", async () => {
  const { changeSkill } = mount("thread");
  fireEvent.click(await button("Review pending skill proposals"));
  fireEvent.click(await button("Review"));
  const text = (await screen.findByLabelText("SKILL.md")) as HTMLTextAreaElement;
  expect(text.readOnly).toBe(true);
  expect(text.value).toBe(content);
  expect(changeSkill).not.toHaveBeenCalled();
  fireEvent.click(await button("Activate for all providers"));
  await waitFor(() => expect(changeSkill).toHaveBeenCalledWith({ action: "publish", name: "chart", markdown: content }));
});

it("edits a shared skill, restores previous versions and disables the skill", async () => {
  const { changeSkill, readSkill } = mount("skills", [shared]);
  fireEvent.click(await button("Edit"));
  const field = (await screen.findByLabelText("SKILL.md")) as HTMLTextAreaElement;
  expect(field.readOnly).toBe(false);
  fireEvent.change(screen.getByLabelText("Skill version"), { target: { value: "1" } });
  const restore = await button("Restore version 1");
  expect(readSkill).toHaveBeenLastCalledWith(null, expect.any(String), "global:present", 1);
  expect(field.readOnly).toBe(true);
  fireEvent.click(restore);
  expect(changeSkill).toHaveBeenCalledWith({ action: "restore", name: "present", version: 1 });
  fireEvent.click(await screen.findByRole("switch", { name: "Enable present" }));
  expect(changeSkill).toHaveBeenCalledWith({ action: "enable", id: "global:present", enabled: false });
});

it("installs a selected GitHub subfolder from main without a provider setting", async () => {
  const { changeSkill } = mount("skills");
  fireEvent.click(await button("Install from GitHub"));
  fireEvent.change(screen.getByLabelText("Repository"), { target: { value: "https://github.com/example/tools.git" } });
  fireEvent.change(screen.getByLabelText("Folder (optional)"), { target: { value: "plugins/sketch" } });
  fireEvent.click(await button("Install"));
  expect(changeSkill).toHaveBeenCalledWith({
    action: "install",
    repository: "example/tools",
    folder: "plugins/sketch",
    branch: "main",
  });
});

it("runs an edited example in a fresh Ask me thread without navigating away after closing Skills", async () => {
  let finish!: (id: string) => void;
  const startThread = vi.fn(() => new Promise<string>(resolve => { finish = resolve; }));
  const client = api(undefined, { skills: async () => [shared, draft], startThread, threadView: vi.fn(api().threadView) });
  render(<App api={client} initial={{ kind: "skills" }} />);
  fireEvent.click(await screen.findByText("Try /present"));
  expect(screen.queryByText("Try /chart")).toBeNull();
  const field = await screen.findByRole("textbox", { name: "Example for /present" });
  fireEvent.change(field, { target: { value: "Show my idea" } });
  expect(startThread).not.toHaveBeenCalled();
  const run = await button("Run example");
  await waitFor(() => expect(run).toHaveProperty("disabled", false));
  fireEvent.click(run);
  expect(startThread).toHaveBeenCalledWith("claude", null, "/present Show my idea", { trust: "ask", model: null, thoughtLevel: null });
  fireEvent.click(await button("Close settings"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await act(async () => finish(SAMPLE_META.id));
  expect(client.threadView).not.toHaveBeenCalled();
});
