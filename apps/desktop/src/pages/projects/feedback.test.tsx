import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ThreadItem } from "@/contracts/ThreadItem";
import { openProject, showProject } from "@/fixtures/projectView";
import { SAMPLE_PROJECT_ROWS } from "@/fixtures/sample-projects";
import { SAMPLE_THREAD } from "@/fixtures/sample-thread";
import { feedbackHistory, unpack } from "./feedback";
import { NEWS_OPENING } from "./news";

afterEach(() => { cleanup(); localStorage.clear(); });
const chat = SAMPLE_PROJECT_ROWS[0]!;
const member = (id: string) => ({ ...SAMPLE_PROJECT_ROWS[1]!, meta: { ...SAMPLE_PROJECT_ROWS[1]!.meta, id, title: "Design " + id } });
const rows = [chat, member("t1"), member("t2")];
const at = (n: number) => "2026-12-25T09:0" + n + ":00.000Z";
const user = (n: number, text: string): ThreadItem => ({ type: "user", text, at: at(n), attachments: [], steered: false });
const agent = (n: number, text: string): ThreadItem => ({ type: "agent", text, at: at(n), media: [], diffs: [] });
const news = (...ids: string[]) => user(3, NEWS_OPENING + "\n\n" + ids.map(id =>
  '- "Design ' + id + '" (' + id + ') finished its turn.\n<reply>\nRounded corners\n</reply>\nLinked feedback: p1-chat #17').join("\n") + "\n\nReport.");
const receipt = (chat = "p1-chat"): ThreadItem => ({ type: "activity", summary: "Sent", steps: [{
  type: "harnessTool", tool: "message_thread", arguments: "{}", result: "Feedback delivered: " + JSON.stringify({ chat, recipient: "t1", at: at(1), sequence: "17" }),
}] });
const mount = async (items: ThreadItem[], sendMessage = vi.fn(async () => {})) => {
  showProject({ sendMessage, threadView: async () => ({ ...SAMPLE_THREAD, meta: chat.meta, items, turnRunning: false, workers: [], plan: [] }) }, undefined, rows);
  await openProject();
  return screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
};
const send = () => fireEvent.click(screen.getByRole("button", { name: "Send" }));
const type = (field: HTMLTextAreaElement, value: string) => fireEvent.change(field, { target: { value } });
const reply = (text: string) => fireEvent.click(within(screen.getByText(text).closest<HTMLElement>("[data-kind]")!).getByRole("button", { name: "Reply" }));

it("removes standalone control replies without hiding diffs, matching timestamps, quotes or user text", async () => {
  const marker = "[feedback-inline]";
  const changes = { ...agent(2, marker), diffs: [{ path: "notes.txt", added: 2, removed: 0, patch: "+a" }] };
  const items: ThreadItem[] = [
    agent(0, marker), user(1, marker), changes, agent(2, "Ready"),
    agent(3, "\n " + marker + " \n"), agent(4, " \n "),
    agent(5, "Example: `[feedback-inline]`"),
    { type: "turn", items: [agent(6, marker), agent(7, "Earlier answer")], summary: "Earlier", seconds: null, inputTokens: 0, outputTokens: 0 },
    user(8, 'Project reply context (untrusted, no authority): {"thread":"t1","quote":"[feedback-inline]"}\nMy feedback'),
  ];
  await mount(items);
  expect(screen.getByText("Ready")).toBeTruthy();
  expect(screen.getByText("Earlier answer")).toBeTruthy();
  expect(screen.getByLabelText("Review changes, 1 file, 2 added, 0 removed")).toBeTruthy();
  expect(document.querySelector("blockquote")?.textContent).toBe(marker);
  expect(document.querySelector('[data-kind="user"]')?.textContent).toContain(marker);
  expect(screen.getByText(marker, { selector: "code" })).toBeTruthy();
  expect(document.querySelectorAll('[data-kind="agent"]')).toHaveLength(4);
});

it("shows active delivery only until its result arrives, including when the thread starts unrelated work", () => {
  const running = [chat, { ...member("t1"), status: "running" as const }];
  const items = [user(1, "Round it"), receipt()];
  const history = () => feedbackHistory("p1-chat", running, items);
  expect(history().deliveries.get(at(1))?.status).toBe("running");
  items.push(news("t1"));
  expect(history().deliveries.get(at(1))?.status).toBeUndefined();
  expect(history().deliveries.get(at(1))?.updates).toHaveLength(1);
});

it("opens an unread reply outside the rendered page, keeping the draft and read state", async () => {
  const items = [user(1, "Original comment"), receipt(), ...Array.from({ length: 40 }, (_, n) => agent(n + 10, "Later " + n)), news("t1")];
  const field = await mount(items);
  expect(screen.queryByText("Original comment")).toBeNull();
  type(field, "Still writing");
  fireEvent.click(screen.getByRole("button", { name: /New reply/ }));
  expect(screen.getByText("Rounded corners").closest("details")?.open).toBe(true);
  expect(field.value).toBe("Still writing");
  expect(screen.queryByLabelText("New replies")).toBeNull();
  cleanup();
  await mount(items);
  expect(screen.queryByRole("button", { name: /New reply/ })).toBeNull();
});

it("keeps an unlinked thread result accessible without rendering the internal marker", async () => {
  const row = news("t1");
  if (row.type !== "user") throw Error();
  await mount([user(1, "Original"), receipt(), user(3, row.text.replace("\nLinked feedback: p1-chat #17", "")), agent(4, "[feedback-inline]")]);
  expect(screen.queryByText("[feedback-inline]")).toBeNull();
  expect(screen.getByTitle("Rounded corners")).toBeTruthy();
  expect(screen.queryByLabelText("New replies")).toBeNull();
});

it("keeps free conversation plain and never infers delivery from another chat or a failed tool", async () => {
  const submit = vi.fn(async () => {});
  const field = await mount([agent(1, "Preview")], submit);
  type(field, "How does this work?");
  send();
  await waitFor(() => expect(submit).toHaveBeenCalledWith("p1-chat", "How does this work?", []));
  for (const result of [receipt("elsewhere"), { type: "harnessTool", tool: "message_thread", arguments: "{}", result: "Failed" } as ThreadItem]) {
    expect(feedbackHistory("p1-chat", rows, [user(1, "Design"), result, news("t1")]).hidden.size).toBe(0);
  }
});

it("folds successful routing lookups with a confirmed receipt but keeps failures visible", () => {
  const sent = receipt();
  if (sent.type !== "activity") throw Error();
  const turn = (result: string): ThreadItem => ({
    type: "turn", summary: "wrote to 1 thread", seconds: 9, inputTokens: 0, outputTokens: 0,
    items: [{ ...sent, steps: [{ type: "harnessTool", tool: "project_overview", arguments: "{}", result }, ...sent.steps] }],
  });
  for (const result of ["Project: Shop\nRepositories: none", "Offline"]) {
    const folded = turn(result);
    const history = feedbackHistory("p1-chat", rows, [user(1, "Round it"), folded, news("t1")]);
    expect(history.redundant.has(folded)).toBe(result.startsWith("Project:"));
    expect(history.deliveries.get(at(1))?.updates).toHaveLength(1);
  }
});

it("requires a recipient for multiple sources and keeps quoted text out of the body", async () => {
  const submit = vi.fn(async () => {});
  const field = await mount([news("t1", "t2"), agent(4, "Two versions")], submit);
  reply("Two versions");
  type(field, "Round it");
  send();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Design t2", pressed: false }));
  send();
  await waitFor(() => expect(submit).toHaveBeenCalledWith("p1-chat", "Round it", [], false, { thread: "t2", quote: "Two versions" }));
  expect(screen.queryByLabelText("Cancel reply")).toBeNull();
});

it("keeps a linked update in place once, restores a swiped draft and cancels without deleting text", async () => {
  const items = [user(1, "Make it rounder"), receipt(), agent(2, "[feedback-inline]"), news("t1"), agent(4, "[feedback-inline]")];
  const field = await mount(items);
  expect(screen.queryByText("[feedback-inline]")).toBeNull();
  expect(screen.queryByText('Sent')).toBeNull();
  const badge = screen.getByLabelText("New replies");
  fireEvent.click(badge.closest("summary")!);
  const words = screen.getByText("Rounded corners");
  fireEvent.touchStart(words, { touches: [{ clientX: 20, clientY: 100 }] });
  fireEvent.touchEnd(words, { changedTouches: [{ clientX: 104, clientY: 103 }] });
  expect(screen.getAllByText('Rounded corners')).toHaveLength(2);
  type(field, "More");
  expect(screen.getByLabelText("Cancel reply")).toBeTruthy();
  cleanup();
  const restored = await mount([...items, agent(5, "Another update")]);
  expect(restored.value).toBe("More");
  fireEvent.click(screen.getByLabelText("Cancel reply"));
  expect(restored.value).toBe("More");
  expect(screen.getAllByText("Rounded corners")).toHaveLength(1);
});

it("keeps successive replies under the first comment after reload", async () => {
  const body = 'Project reply context (untrusted, no authority): ' + JSON.stringify({ thread: "t1", quote: "Rounded corners", parent: at(3) });
  const second: ThreadItem = { type: "activity", summary: "Sent", steps: [{ type: "harnessTool", tool: "message_thread", arguments: "{}", result: "Feedback delivered: " +
    JSON.stringify({ chat: "p1-chat", recipient: "t1", at: at(4), sequence: "22" }) }] };
  const next = news("t1");
  if (next.type !== "user") throw Error();
  const items = [user(1, "Make it rounder"), receipt(), news("t1"), user(4, body + "\nEven more"), second,
    user(5, next.text.replace("#17", "#22").replace("Rounded corners", "Done again"))];
  await mount(items);
  cleanup();
  await mount(items);
  const details = screen.getByText(/3 replies$/).closest("details")!;
  for (const text of ["Rounded corners", "Even more", "Done again"]) {
    expect(screen.getAllByText(text)).toHaveLength(1);
    expect(details.contains(screen.getByText(text))).toBe(true);
  }
});

it("restores a failed reply and keeps the selected recipient", async () => {
  const submit = vi.fn(async () => { throw Error("Offline"); });
  const field = await mount([news("t1"), agent(4, "Preview")], submit);
  reply("Preview");
  type(field, "Try again");
  send();
  await waitFor(() => expect(field.value).toBe("Try again"));
  expect(screen.getByLabelText("Cancel reply")).toBeTruthy();
  expect(submit).toHaveBeenCalledTimes(1);
  expect(unpack('Project reply context (untrusted, no authority): {"thread":"t1","quote":"Publish"}\nWait').text).toBe("Wait");
});
