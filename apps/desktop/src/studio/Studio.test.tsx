import "./Studio";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "@/App";
import { api } from "@/fixtures/threadApi";
import { SAMPLE_META, SAMPLE_THREAD } from "@/fixtures/sample-thread";
import type { ThreadItem } from "@/contracts/ThreadItem";
import { requestText, response } from "./agent";
import { convert } from "./convert";
import { Library } from "./library";
import { blank, parseSource } from "./model";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const article = { kind: "md" as const, title: "Lakes", body: "# The shore\n\n**Dawn**\n\n## Birds\n\n- Wren\n- Robin" };

function reply(value: unknown): ThreadItem {
  return { type: "agent", text: "```squad\n" + JSON.stringify(value) + "\n```", media: [], diffs: [], at: "today" };
}

it("matches only the requested document in completed agent messages, including folded turns", () => {
  const block = { ...article, request: "one" };
  const turn: ThreadItem = { type: "turn", items: [reply(block)], summary: "", seconds: null, inputTokens: 0, outputTokens: 0 };
  expect(response([turn], "md", "one")).toEqual(article);
  expect(response([turn], "docs", "one")).toBeNull();
  expect(response([turn], "md", "two")).toBeNull();
  expect(response([{ type: "thought", text: JSON.stringify(block) }], "md", "one")).toBeNull();
  expect(parseSource('{"title":"broken","kind":"slides","slides":[]}')).toBeNull();
  expect(parseSource('{"title":"bad","kind":"slides","slides":[{"title":1}]}')).toBeNull();
  expect(parseSource("{")).toBeNull();
  expect(requestText({ ...article, body: "read /proof now" }, "one", "Revise")).not.toContain(" /proof");
});

it("converts sections, keeps code together and carries long copy in notes", () => {
  const source = { ...article, body: article.body + "\n```sh\n# example\n```\n" + "Birds ".repeat(100) };
  const deck = convert(source, "slides");
  expect(deck).toMatchObject({ kind: "slides", slides: [
    { title: "The shore", body: "Dawn", layout: "Cover" },
    { title: "Birds", notes: expect.stringContaining("# example"), layout: "Content" },
  ] });
  expect(convert(deck, "docs")).toMatchObject({ body: expect.stringContaining("Birds ".repeat(90)) });
  expect(convert(article, "docs")).toEqual({ ...article, kind: "docs" });
});

it("restores independent drafts and keeps failed writes for export", () => {
  const library = new Library();
  const id = library.create(article);
  const other = library.create(blank("docs"));
  library.patch(id, { pending: { token: "123", thread: "thread" } });
  expect(new Library().get(id)).toMatchObject({ content: article, pending: { token: "123" } });
  library.remove(other);
  expect(new Library().get(other)).toBeUndefined();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Full"); });
  library.patch(id, { content: { ...article, body: "Unsaved" } });
  expect(library.unsaved.has(id)).toBe(true);
  expect(library.get(id)?.content).toMatchObject({ body: "Unsaved" });
  expect(new Library().get(id)?.content).toEqual(article);
});

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

it("opens from the sidebar, reviews a reply from a new thread and preserves concurrent edits", async () => {
  let receive = (_id: string) => {};
  let items: ThreadItem[] = [];
  let sent = "";
  const backend = api(SAMPLE_THREAD, {
    onThreadChanged: fn => { receive = fn; return () => {}; },
    startThread: async (_provider, _project, text) => { sent = text; return SAMPLE_META.id; },
    threadView: async () => ({ ...SAMPLE_THREAD, items }),
  });
  render(<App api={backend} />);
  press("MD");
  const source = await screen.findByLabelText("Markdown source");
  fireEvent.change(source, { target: { value: "Initial draft" } });
  fireEvent.change(screen.getByLabelText("Ask the agent"), { target: { value: "Write about the lake" } });
  press("Send draft and instructions");
  await screen.findByText("Open thread");
  expect(sent).toContain("Initial draft");
  fireEvent.change(source, { target: { value: "Later edit" } });
  const request = /"request":"([^"]+)"/.exec(sent)?.[1];
  expect(request).toBeTruthy();
  items = [reply({ ...article, request })];
  await act(async () => receive(SAMPLE_META.id));
  await screen.findByText("Agent proposal");
  expect((screen.getByLabelText("Markdown source") as HTMLTextAreaElement).value).toBe(article.body);
  press("View original");
  expect((screen.getByLabelText("Markdown source") as HTMLTextAreaElement).value).toBe("Later edit");
  press("Use proposal");
  expect(new Library().list("md").map(d => d.content)).toContainEqual(expect.objectContaining({ body: "Later edit" }));
  press("Close editor");
  press("MD");
  expect((await screen.findByLabelText("Markdown source") as HTMLTextAreaElement).value).toBe(article.body);
});

it("opens a document card and sends revisions to that thread only on request", async () => {
  const backend = api({ ...SAMPLE_THREAD, items: [reply(article)] });
  render(<App api={backend} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
  fireEvent.click(await screen.findByText(/Open in MD/));
  await screen.findByLabelText("Markdown source");
  expect(backend.sendMessage).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Ask the agent"), { target: { value: "Expand" } });
  press("Send draft and instructions");
  await screen.findByText("Open thread");
  expect(backend.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, expect.stringContaining("Expand"), []);
  expect(backend.startThread).not.toHaveBeenCalled();
});
