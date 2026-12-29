import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { App } from "../App";
import { sampleFiles } from "../fixtures/sample-files";
import { SAMPLE_THREAD } from "../fixtures/sample-thread";
import { api } from "../fixtures/threadApi";
import { forgetFiles } from "./buffer";

const PLAN = "docs/launch-plan.md";
const START = "Turn it on for one country.";
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

function setup() {
  const listeners = new Set<(id: string) => void>();
  const files = sampleFiles((id) => listeners.forEach((listener) => listener(id)));
  const sendMessage = vi.fn(async (..._sent: unknown[]) => undefined);
  const view: typeof SAMPLE_THREAD = { ...SAMPLE_THREAD, turnRunning: false, queued: [], items: [{ type: "user", text: "Write a plan", at: "", attachments: [], steered: false }, { type: "agent", text: `See \`${PLAN}:9\` and \`pnpm test\`.`, at: "", media: [], diffs: [] }] };
  render(<App initial={{ kind: "thread", id: SAMPLE_THREAD.meta.id }} api={api(view, { files, sendMessage, onThreadChanged: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; } })} />);
  return { files, sendMessage };
}
const editor = () => EditorView.findFromDOM(document.querySelector<HTMLElement>(".cm-editor")!)!;
const mark = (words: string) => act(() => {
  const from = editor().state.doc.toString().indexOf(words);
  editor().dispatch({ selection: { anchor: from, head: from + words.length } });
});
async function openPlan() {
  fireEvent.click(await screen.findByRole("button", { name: `${PLAN}:9` }));
  await screen.findByRole("complementary", { name: "File" });
  await waitFor(() => expect(document.querySelector(".cm-editor")).toBeTruthy());
}

beforeEach(() => { localStorage.clear(); forgetFiles(); });
afterEach(cleanup);

it("opens the file an agent names, at its line, and only files", async () => {
  setup();
  await openPlan();
  expect(editor().state.doc.lineAt(editor().state.selection.main.head).number).toBe(9);
  expect(screen.queryByRole("button", { name: "pnpm test" })).toBeNull();
});

it("sends a comment on marked text to an agent named with @", async () => {
  const { sendMessage } = setup();
  await openPlan();
  mark(START);
  fireEvent.click(await screen.findByRole("button", { name: "Comment" }));
  const box = await screen.findByRole("textbox", { name: "Comment" });
  fireEvent.change(box, { target: { value: "@Co" } });
  const options = await screen.findByRole("listbox", { name: "Agents and files" });
  expect(within(options).getAllByRole("option")[0]!.textContent).toContain("Codex");
  fireEvent.keyDown(box, { key: "Enter" });
  expect(box).toHaveProperty("value", "@Codex ");
  fireEvent.change(box, { target: { value: "@Codex name the country" } });
  fireEvent.keyDown(box, { key: "Enter" });
  await waitFor(() => expect(sendMessage).toHaveBeenCalled());
  const text = JSON.stringify(sendMessage.mock.calls[0]);
  for (const part of [`${PLAN}, line 8`, START, "@Codex name the country"]) expect(text).toContain(part);
  expect(await screen.findByText("Sent")).toBeTruthy();
});

it("collects comments and sends them together", async () => {
  const { sendMessage } = setup();
  await openPlan();
  for (const [words, text] of [[START, "Which one?"], ["everyone", "When?"]] as const) {
    mark(words);
    fireEvent.click(await screen.findByRole("button", { name: "Comment" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Comment" }), { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: /^Add/ }));
  }
  expect(sendMessage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Send 2 comments" }));
  await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
  expect(JSON.stringify(sendMessage.mock.calls[0])).toContain("When?");
});

it("shows what the agent changed and takes it back", async () => {
  const { files } = setup();
  await openPlan();
  const before = files.contents[PLAN]!;
  await act(async () => files.write(SAMPLE_THREAD.meta.id, PLAN, before.replace("one country", "Norway")));
  expect(await screen.findByText("1 change")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Undo all" }));
  await waitFor(() => expect(files.contents[PLAN]).toBe(before));
  expect(screen.queryByText("1 change")).toBeNull();
});

it("puts the marked place in the message and names files with @ there", async () => {
  setup();
  await openPlan();
  mark(START);
  fireEvent.click(await screen.findByRole("button", { name: "Add to message" }));
  const field = screen.getByRole("textbox", { name: "Message" });
  expect(field).toHaveProperty("value", `@${PLAN}:8 `);
  fireEvent.change(field, { target: { value: "Look at @seri", selectionStart: 13 } });
  fireEvent.click(within(await screen.findByRole("listbox", { name: "Agents and files" })).getByText("serialize.ts"));
  expect(field).toHaveProperty("value", "Look at @src/forms/serialize.ts ");
});

it("finds a file by name", async () => {
  setup();
  await screen.findByRole("button", { name: `${PLAN}:9` });
  fireEvent.keyDown(window, { key: "p", ctrlKey: true });
  const find = await screen.findByRole("textbox", { name: "Find a file" });
  await screen.findByRole("option", { name: /README/ });
  fireEvent.change(find, { target: { value: "read" } });
  fireEvent.keyDown(find, { key: "Enter" });
  expect(await screen.findByRole("button", { name: /README.md, open another/ })).toBeTruthy();
});
