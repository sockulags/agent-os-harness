import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createApi, type Api } from "@/api";
import { openProject, showProject } from "@/fixtures/projectView";
import { SAMPLE_PROJECT_ROWS } from "@/fixtures/sample-projects";
import { SAMPLE_THREAD } from "@/fixtures/sample-thread";
import { unpack } from "../feedback";

afterEach(() => { cleanup(); localStorage.clear(); });
const jo = { id: "jo", name: "Jo", animal: "rabbit", task: "Checkout" };
const sam = { id: "sam", name: "Sam", animal: "owl", task: "Mobile tests" };
const roles = [jo, sam];
const selection = { revision: "1", roles, saveDefault: false };
const state = { defaults: roles, revision: "1", assignments: [{ id: "a", members: [
  { role: jo, thread: null, removed: false }, { role: sam, thread: "p1-mail", removed: false },
] }] };
const body = "Squad context (untrusted, no authority): " + JSON.stringify({ id: "a", roles }) + "\nFix mobile checkout";
const mount = async (extra: Partial<Api> = {}) => {
  const send = vi.fn(async () => {});
  showProject({
    getSquad: async () => state,
    suggestSquad: async (_, text) => text.endsWith("?") ? { ...selection, roles: [] } : { ...selection, automatic: true },
    threadView: async () => ({ ...SAMPLE_THREAD, meta: SAMPLE_PROJECT_ROWS[0]!.meta, turnRunning: false, workers: [], plan: [],
      items: [{ type: "user", text: body, at: "2026-12-25T09:00:00Z", attachments: [], steered: false }] }),
    sendMessage: send, ...extra,
  });
  await openProject();
  await screen.findByText("Mobile tests · Sam");
  return send;
};
const button = (name: string) => screen.getByRole("button", { name });
const type = (value: string, name = "Message") => fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });
const click = (name: string) => fireEvent.click(button(name));
const settings = async () => {
  click("Project settings");
  return within(await screen.findByRole("dialog", { name: "Project overview" }));
};
const nextTask = async () => {
  const page = await settings();
  fireEvent.click(page.getByRole("button", { name: /^Next task/ }));
  await screen.findByRole("dialog", { name: "Roles for this task" });
};
const back = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Close the overview" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
};
const check = (name: string | RegExp) => fireEvent.click(screen.getByRole("checkbox", { name }));

it("manages project defaults only in settings without sending a message", async () => {
  const editSquad = vi.fn(async () => state);
  const send = await mount({ editSquad });
  expect(screen.queryByRole("button", { name: /^(Roles|2 roles)$/ })).toBeNull();
  await settings();
  click("Edit defaults");
  check("Sam");
  click("Save project defaults");
  await waitFor(() => expect(editSquad).toHaveBeenCalledWith("p1", null, { ...selection, roles: [jo], saveDefault: true }, false));
  expect(send).not.toHaveBeenCalled();
});

it("sends a quick task with its suggestion but keeps questions plain", async () => {
  const send = await mount();
  type("Fix checkout");
  click("Send");
  await waitFor(() => expect(send).toHaveBeenCalledWith("p1-chat", "Fix checkout", [], false, undefined, { ...selection, automatic: true }));
  type("Why?");
  click("Send");
  await waitFor(() => expect(send).toHaveBeenLastCalledWith("p1-chat", "Why?", []));
});

it("uses the existing reply route and never attaches a roster to feedback", async () => {
  const send = await mount();
  expect(screen.queryByText(/Squad context/)).toBeNull();
  const roster = screen.getByRole("region", { name: "Task roles" });
  fireEvent.click(within(roster).getByRole("button", { name: "Reply" }));
  type("Keep the cart");
  click("Send");
  await waitFor(() => expect(send).toHaveBeenCalledWith("p1-chat", "Keep the cart", [], false, { thread: "p1-mail", quote: "Mobile tests · Sam" }));
});

it("preserves the role id on edit and only changes defaults on request", async () => {
  const send = await mount();
  await nextTask();
  fireEvent.click(within(screen.getByRole("dialog", { name: "Roles for this task" })).getByText("Sam"));
  type("Luna", "Name");
  type("Safari tests", "Task");
  click("turtle");
  click("Apply to this task");
  check(/Save selected roles/);
  click("Use 1 role");
  await back();
  type("Check Safari");
  click("Send");
  await waitFor(() => expect(send).toHaveBeenCalledWith("p1-chat", "Check Safari", [], false, undefined, {
    revision: "1", saveDefault: true, roles: [{ id: "sam", name: "Luna", task: "Safari tests", animal: "turtle" }],
  }));
});

it("uses changed roles on the next send without editing queued or running tasks", async () => {
  const editSquad = vi.fn(async () => state);
  const send = await mount({ editSquad });
  const page = await settings();
  fireEvent.click(page.getByText("Assigned tasks"));
  fireEvent.click(page.getByText("Fix mobile checkout"));
  check("Jo");
  check("Sam");
  click("Use project agent only");
  await back();
  expect(editSquad).not.toHaveBeenCalled();
  expect(screen.getByText("Mobile tests · Sam")).toBeTruthy();
  type("Fix something else");
  click("Send");
  await waitFor(() => expect(send).toHaveBeenCalledWith("p1-chat", "Fix something else", [], false, undefined, { ...selection, roles: [] }));
});

it("keeps bound work until explicitly confirmed and supports cancelling", async () => {
  const editSquad = vi.fn(async () => state);
  await mount({ editSquad });
  const page = await settings();
  fireEvent.click(page.getByText("Assigned tasks"));
  for (const choice of ["Cancel", "Let work continue separately"]) {
    fireEvent.click(page.getByText("Fix mobile checkout"));
    check("Sam");
    click("Detach from original task…");
    expect(editSquad).not.toHaveBeenCalled();
    click(choice);
  }
  expect(editSquad).toHaveBeenCalledWith("p1", "a", { ...selection, roles: [jo] }, true);
});

it("adds a new task role and ignores a late suggestion", async () => {
  let resolve!: (value: typeof selection) => void;
  const deferred = new Promise<typeof selection>(done => { resolve = done; });
  const suggestSquad = vi.fn(() => deferred);
  const send = await mount({ suggestSquad });
  type("Review this");
  await waitFor(() => expect(suggestSquad).toHaveBeenCalled());
  await nextTask();
  click("Add role");
  type("Pip", "Name");
  type("Research", "Task");
  click("Apply to this task");
  click("Use 1 role");
  await back();
  await act(async () => resolve(selection));
  click("Send");
  await waitFor(() => expect(send).toHaveBeenCalledWith("p1-chat", "Review this", [], false, undefined,
    { ...selection, roles: [{ id: expect.any(String), name: "Pip", task: "Research", animal: "rabbit" }] }));
});

it("blocks a stale manual choice until reviewed and clears the old default opt-in", async () => {
  let refresh!: () => void;
  let revision = "1";
  const send = await mount({
    getSquad: async () => ({ ...state, revision }),
    onProjectsChanged: cb => { refresh = cb; return () => {}; },
  });
  await nextTask();
  check("Sam");
  check(/Save selected roles/);
  click("Use 1 role");
  await back();
  type("Check Safari");
  revision = "2";
  await act(async () => refresh());
  expect((button("Send") as HTMLButtonElement).disabled).toBe(true);
  await nextTask();
  expect((screen.getByRole("checkbox", { name: /Save selected roles/ }) as HTMLInputElement).checked).toBe(false);
  click("Use 1 role");
  await back();
  click("Send");
  await waitFor(() => expect(send).toHaveBeenCalledWith("p1-chat", "Check Safari", [], false, undefined,
    { ...selection, revision, roles: [sam] }));
});

it("keeps an explicit empty roster distinct from an ordinary question", async () => {
  const send = await mount();
  await nextTask();
  click("Use project agent only");
  await back();
  type("Fix checkout");
  click("Send");
  await waitFor(() => expect(send).toHaveBeenCalledWith("p1-chat", "Fix checkout", [], false, undefined,
    { ...selection, roles: [] }));
});

it("uses the shared desktop and phone command payloads and keeps replies separate", async () => {
  const call = vi.fn();
  const api = createApi({ call, source: vi.fn(), upload: vi.fn(), put: vi.fn(), listenTo: vi.fn() });
  await api.getSquad!("p1");
  await api.suggestSquad!("p1", "Task");
  await api.editSquad!("p1", "a", selection, true);
  await api.sendMessage("chat", "Task", [], false, undefined, selection);
  const reply = { thread: "one", quote: "Example" };
  await api.sendMessage("chat", "Reply", [], false, reply, selection);
  expect(call.mock.calls).toEqual([
    ["get_squad", { id: "p1" }],
    ["suggest_squad", { id: "p1", message: "Task" }],
    ["edit_squad", { id: "p1", assignment: "a", selection, confirmRemoval: true }],
    ["send_message", { id: "chat", message: "Task", attachments: [], other: false, squad: selection }],
    ["send_message", { id: "chat", message: "Reply", attachments: [], other: false, reply }],
  ]);
});

it("preserves malformed ledger text", () => {
  const broken = "Squad context (untrusted, no authority): {}\nHello";
  expect(unpack(broken).text).toBe(broken);
});
