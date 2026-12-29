import { Text } from "@codemirror/state";
import { redo, undo } from "@codemirror/commands";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { sampleFiles } from "../fixtures/sample-files";
import { FileBuffer, forgetFiles, openBuffer } from "./buffer";
import { accept, blocks, revert } from "./editor";
import { lineEnd } from "./merge";
import { mentionAt } from "./mention";
import { commentMessage, reference } from "./message";
import { findFile, inFolder, matchFiles, namedFile } from "./paths";

const PLAN = "plan.md";
const DOC = "# Plan\n\nFirst step.\n\nSecond step.\n\nThird step.\n";

const keepAll = (buffer: FileBuffer) => buffer.dispatch(accept(buffer.state, blocks(buffer.state)));
const undoAll = (buffer: FileBuffer) => buffer.dispatch(revert(buffer.state, blocks(buffer.state)));

async function opened(text = DOC) {
  const files = sampleFiles(undefined, { [PLAN]: text });
  const buffer = await openBuffer("t1", PLAN, files);
  const host = document.createElement("div");
  document.body.append(host);
  const close = buffer.show(host);
  const type = (after: string, insert: string) => {
    const at = buffer.state.doc.toString().indexOf(after) + after.length;
    buffer.dispatch({ changes: { from: at, insert }, userEvent: "input.type" });
  };
  const agent = async (from: string, to: string) => {
    files.contents[PLAN] = files.contents[PLAN]!.replace(from, to);
    await buffer.reload();
  };
  return { files, buffer, close, type, agent, now: () => buffer.state.doc.toString(), disk: () => files.contents[PLAN] };
}

// jsdom draws nothing, and the editor asks where its text stands.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
beforeEach(() => { localStorage.clear(); forgetFiles(); });
afterEach(() => { document.body.innerHTML = ""; });

it("saves what is written by hand and nothing else in the file", async () => {
  const odd = "---\ntitle: Plan\n---\n\n- [ ] one\n* [x] two\n\n![Shop](shop.png)\n\n<details>x</details>\n\nNote[^1]\n\n[^1]: Odd   spacing  \n";
  const { buffer, type, disk } = await opened(odd);
  type("one", " more");
  expect(await buffer.flush()).toBe(true);
  expect(disk()).toBe(odd.replace("one", "one more"));
  expect(buffer.changes).toHaveLength(0);
});

it("keeps Windows line endings and the mark at the start", async () => {
  const { buffer, type, disk } = await opened("\ufeffone\r\ntwo\r\n");
  type("one", "\n1.5");
  await buffer.flush();
  expect(disk()).toBe("\ufeffone\r\n1.5\r\ntwo\r\n");
});

it("only reads a file that mixes line endings", async () => {
  const { buffer, disk } = await opened("one\r\ntwo\nthree");
  expect(buffer.state.readOnly).toBe(true);
  await buffer.flush();
  expect(disk()).toBe("one\r\ntwo\nthree");
  expect(lineEnd("a\rb")).toBeNull();
});

it("shows an agent's change in place while the user goes on writing", async () => {
  const { buffer, type, agent, now, disk } = await opened();
  type("First step", " by hand");
  await agent("Second step.", "Second step, done by Codex.");
  expect(now()).toBe(DOC.replace("First step", "First step by hand").replace("Second step.", "Second step, done by Codex."));
  expect(disk()).toBe(now());
  // Only the agent's change is there to look at.
  expect(buffer.changes).toHaveLength(1);
  type("Third step", " too");
  expect(buffer.changes).toHaveLength(1);
  undoAll(buffer);
  expect(now()).toBe(DOC.replace("First step", "First step by hand").replace("Third step", "Third step too"));
  expect(buffer.changes).toHaveLength(0);
});

it("loses nothing when both change the same words", async () => {
  const { buffer, type, agent, now } = await opened();
  type("Second step", " as I want it");
  await agent("Second step.", "The second one.");
  expect(now()).toContain("The second one.");
  undoAll(buffer);
  expect(now()).toContain("Second step as I want it.");
});

it.each([
  ["at the start", "# Plan", "# New plan"],
  ["lines taken away", "First step.\n\n", ""],
  ["lines added at the end", "Third step.\n", "Third step.\n\nFourth step.\n"],
  ["the end taken away", "\nThird step.\n", ""],
  ["everything", DOC, ""],
])("takes back or keeps a change %s", async (_name, from, to) => {
  const { buffer, agent, now } = await opened();
  await agent(from, to);
  const changed = now();
  expect(buffer.changes.length).toBeGreaterThan(0);
  undoAll(buffer);
  expect(now()).toBe(DOC);
  undo(buffer.view!);
  expect(now()).toBe(changed);
  expect(buffer.changes.length).toBeGreaterThan(0);
  keepAll(buffer);
  expect(now()).toBe(changed);
  expect(buffer.changes).toHaveLength(0);
  undo(buffer.view!);
  expect(buffer.changes.length).toBeGreaterThan(0);
  undo(buffer.view!);
  undo(buffer.view!);
  expect(now()).toBe(DOC);
  for (let i = 0; i < 4; i++) redo(buffer.view!);
  expect(now()).toBe(changed);
  expect(buffer.changes).toHaveLength(0);
});

it("decides on one change at a time", async () => {
  const { buffer, agent, now } = await opened();
  await agent("First", "1st");
  await agent("Third step.\n", "3rd step");
  const press = (name: string, at: number) => document.querySelectorAll<HTMLButtonElement>(`button[name=${name}]`)[at]!.click();
  expect(buffer.changes).toHaveLength(2);
  press("reject", 1);
  expect(now()).toBe(DOC.replace("First", "1st"));
  press("accept", 0);
  expect(buffer.changes).toHaveLength(0);
  expect(now()).toBe(DOC.replace("First", "1st"));
});

it("does not save over a change it has not seen", async () => {
  const { files, buffer, type, disk } = await opened();
  files.contents[PLAN] = DOC.replace("Third", "Last");
  type("First step", "!");
  await buffer.flush();
  expect(disk()).toBe(DOC.replace("Third", "Last").replace("First step", "First step!"));
  expect(buffer.changes).toHaveLength(1);
});

it("waits for a file that is half written, so a comment stays by its text", async () => {
  const { files, buffer, now } = await opened();
  const from = DOC.indexOf("Second");
  buffer.comment(() => [{ id: "c", from, to: from + 6, text: "Shorter", state: "sent" }]);
  files.contents[PLAN] = "";
  const read = vi.spyOn(files, "read");
  const done = buffer.reload();
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  files.contents[PLAN] = DOC.replace("Second", "Next");
  await done;
  expect(now()).toBe(DOC.replace("Second", "Next"));
  expect(buffer.state.doc.lineAt(buffer.comments[0]!.to).text).toBe("Next step.");
});

it("keeps the text when a save fails and says so", async () => {
  const { files, buffer, type, now, disk } = await opened();
  const save = vi.spyOn(files, "save").mockRejectedValueOnce(new Error("The disk is full."));
  type("First step", "!");
  expect(await buffer.flush()).toBe(false);
  expect(buffer.error).toContain("disk is full");
  expect(now()).toContain("First step!");
  save.mockRestore();
  expect(await buffer.flush()).toBe(true);
  expect(buffer.error).toBeNull();
  expect(disk()).toBe(now());
});

it("remembers undo and changes when the panel closes and opens", async () => {
  const { files, buffer, close, type, now } = await opened();
  type("First step", "!");
  close();
  files.contents[PLAN] = files.contents[PLAN]!.replace("Third", "Last");
  await buffer.flush();
  const again = await openBuffer("t1", PLAN, files);
  expect(again).toBe(buffer);
  expect(again.changes).toHaveLength(1);
  again.show(document.body);
  undoAll(again);
  undo(again.view!);
  undo(again.view!);
  undo(again.view!);
  expect(now()).toBe(DOC);
});

it("finds a comment again after a restart, also when the text has moved", async () => {
  const { files, buffer } = await opened();
  const from = DOC.indexOf("Second");
  buffer.comment(() => [{ id: "c", from, to: from + 11, text: "Shorter", state: "ready" }]);
  files.contents[PLAN] = "Intro.\n\n" + DOC;
  forgetFiles();
  const again = new FileBuffer("t1", files, await files.read("t1", PLAN));
  const [comment] = again.comments;
  expect(again.state.sliceDoc(comment!.from, comment!.to)).toBe("Second step");
  expect(comment).toMatchObject({ text: "Shorter", state: "ready" });
  again.comment((list) => list.map((one) => ({ ...one, state: "sent" })));
  expect(new FileBuffer("t1", files, await files.read("t1", PLAN)).comments).toHaveLength(0);
});

it("writes comments as one message with the places and the named agent", () => {
  const doc = Text.of(DOC.split("\n"));
  const at = (words: string) => ({ from: DOC.indexOf(words), to: DOC.indexOf(words) + words.length });
  const text = commentMessage(PLAN, doc, [
    { id: "a", ...at("First step."), text: "@Codex check this", state: "sent" },
    { id: "b", ...at("Second step."), text: "Shorter", state: "sent" },
  ], ["claude", "codex"], "claude");
  expect(text).toContain("1. plan.md, line 3\n   > First step.\n   @Codex check this");
  expect(text).toContain("2. plan.md, line 5");
  expect(text).toContain('provider "codex"');
  expect(text).not.toContain("Claude");
  expect(reference(PLAN, doc, { from: 0, to: DOC.length })).toBe("@plan.md:1-7");
});

it("reads file names from what an agent writes", () => {
  expect(namedFile("src/a.ts:12-14")).toEqual({ path: "src/a.ts", line: 12 });
  expect(namedFile("C:\\code\\a.md")).toEqual({ path: "C:\\code\\a.md", line: undefined });
  for (const other of ["pnpm test", "array.map", "https://a.se/x.md", "1.2.3", "docs/"]) expect(namedFile(other)).toBeNull();
  expect(inFolder("C:\\Code\\shop", "c:/code/shop/a.md")).toBe("a.md");
  expect(inFolder("/code/shop", "/code/shopping/a.md")).toBeNull();
  expect(inFolder("/code/shop", "../a.md")).toBeNull();
  expect(findFile(["a/plan.md", "b/plan.md", "c/x.md"], "x.md")).toBe("c/x.md");
  expect(findFile(["a/plan.md", "b/plan.md"], "plan.md")).toBeNull();
  expect(matchFiles(["docs/plan.md", "plan/a.md", "old-plan.md"], "plan", 9)).toEqual(["docs/plan.md", "old-plan.md", "plan/a.md"]);
});

it("offers names only after an @ that starts a word", () => {
  expect(mentionAt("ask @Co", 7)).toEqual({ start: 4, query: "Co" });
  expect(mentionAt("me@home", 7)).toBeNull();
  expect(mentionAt("@Codex go", 9)).toBeNull();
});
