import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { SAMPLE_CHANGES, reviewPreview } from "./fixtures/sample-changes";
import { patchLines } from "./pages/PatchLines";
import { ReviewChanges, type ChangesApi } from "./pages/ReviewChanges";
import { reviewMessage } from "./pages/reviewDraft";

const PATH = "src/forms/serialize.ts";
const pull = { number: 7, title: "Keep the postcode", base: "main", fork: false, branch: "fix", head: SAMPLE_CHANGES.head, body: "", blocked: null, dependsOn: null, issues: [], checks: [] };
const project = (row: object | null) => vi.fn(async () => ({ repository: "org/app", branch: "fix", pulls: row ? [{ ...pull, ...row }] : [] }));

function setup(overrides: ChangesApi = {}, send = vi.fn(async (_text: string) => true)) {
  const threadChanges = vi.fn(reviewPreview.threadChanges!);
  const filePatch = vi.fn(reviewPreview.filePatch!);
  const keepSeen = vi.fn(reviewPreview.keepSeen!);
  const api = { threadChanges, filePatch, keepSeen, ...overrides };
  const ui = (props: { revision?: string; busy?: boolean; onAnswer?(): void } = {}) => <ReviewChanges id="t1" api={api} busy={false} revision="1" send={send} {...props} />;
  return { threadChanges, filePatch, keepSeen, send, ui, ...render(ui()) };
}
const open = async (path: string) => fireEvent.click(await screen.findByRole("button", { name: new RegExp("^" + path.replace(/[./]/g, "\\$&")) }));
async function comment(line: string, text: string) {
  fireEvent.click(await screen.findByRole("button", { name: "Comment on " + line }));
  fireEvent.change(screen.getByPlaceholderText("What should change?"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Save comment" }));
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

it("numbers lines as in the file, also when a line looks like a header", () => {
  expect(patchLines("@@ -3,2 +3,2 @@ fn\n same\n---- old\n+new\n").map((line) => [line.kind, line.old, line.new, line.text])).toEqual([
    ["hunk", 3, 3, "fn"], ["same", 3, 3, "same"], ["old", 4, 4, "--- old"], ["new", 5, 4, "new"],
  ]);
});

it("sends every comment as one round and then shows only what is new", async () => {
  const { threadChanges, filePatch, keepSeen, send, ui, rerender } = setup();
  await open(PATH);
  await comment("removed line 17", "Why was this here?");
  await comment("line 18", "Say which form.");
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Send 2 comments" }));
  await screen.findByText("1 round sent");
  expect(send).toHaveBeenCalledOnce();
  const text = send.mock.calls[0]![0];
  expect(text).toContain(`1. ${PATH}, removed line 17\n   > .filter(([name]) => !name.endsWith("code"))\n   Why was this here?`);
  expect(text).toContain(`2. ${PATH}, line 18`);
  expect(keepSeen).toHaveBeenCalledExactlyOnceWith("t1", SAMPLE_CHANGES.base, PATH, PATH + "@1");
  expect(screen.getAllByText(/Sent in round 1/)).toHaveLength(2);

  // The agent changes the file: it is news again, compared with what the user read.
  threadChanges.mockResolvedValue({ ...SAMPLE_CHANGES, files: SAMPLE_CHANGES.files.map((file) => file.path === PATH ? { ...file, stamp: PATH + "@2" } : file) });
  filePatch.mockResolvedValue({ patch: "@@ -17 +17 @@\n-old\n+// The address form only.\n", since: true, cut: false });
  rerender(ui({ revision: "2" }));
  expect(await screen.findByText("Changed since you read it")).toBeTruthy();
  expect(threadChanges).toHaveBeenLastCalledWith("t1", SAMPLE_CHANGES.base);
  expect(await screen.findByText("Only what is new since you read it.")).toBeTruthy();
  expect(filePatch).toHaveBeenLastCalledWith("t1", SAMPLE_CHANGES.base, PATH, PATH + "@1");
  // Comments whose line is gone stay readable.
  expect(screen.getByText("Say which form.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show the whole change" }));
  await waitFor(() => expect(filePatch).toHaveBeenLastCalledWith("t1", SAMPLE_CHANGES.base, PATH, null));
});

it("keeps the next note and any edits made while a round is being sent", async () => {
  const { send } = setup();
  let finish!: (ok: boolean) => void;
  send.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  await open(PATH);
  await comment("line 18", "Shorter.");
  const note = screen.getByLabelText("Comment on the whole change");
  fireEvent.change(note, { target: { value: "First note" } });
  fireEvent.click(screen.getByRole("button", { name: "Send 1 comment" }));
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(send.mock.calls[0]![0]).toContain("First note");
  expect(send.mock.calls[0]![0]).toContain("Shorter.");

  fireEvent.change(note, { target: { value: "Next note" } });
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByLabelText("Edit comment"), { target: { value: "One line." } });
  fireEvent.click(screen.getByRole("button", { name: "Save comment" }));
  finish(true);
  await screen.findByText("1 round sent");
  expect(note).toHaveProperty("value", "Next note");
  fireEvent.click(screen.getByRole("button", { name: "Send 1 comment" }));
  await screen.findByText("2 rounds sent");
  expect(send.mock.calls[1]![0]).toContain("Next note");
  expect(send.mock.calls[1]![0]).toContain("One line.");
  expect(note).toHaveProperty("value", "");
});

it("keeps comments when they cannot be sent, and after the review is closed", async () => {
  const send = vi.fn(async () => false);
  const { unmount } = setup({}, send);
  await open(PATH);
  await comment("line 18", "Shorter.");
  fireEvent.click(screen.getByRole("button", { name: "Send 1 comment" }));
  expect((await screen.findByRole("alert")).textContent).toContain("still here");
  unmount();
  setup();
  expect(await screen.findByRole("button", { name: "Send 1 comment" })).toBeTruthy();
});

it("goes on to the next unread file, and does not mark one that has changed meanwhile", async () => {
  const keepSeen = vi.fn(async (_id: string, _base: string, path: string) => { if (path === PATH) throw new Error("This file changed while you looked at it."); });
  setup({ keepSeen });
  const files = within(await screen.findByRole("list", { name: "Changed files" }));
  // The code comes first, and the first of it is open.
  expect(await files.findByRole("button", { name: /^src\/forms\/serialize\.test\.ts/, expanded: true })).toBeTruthy();
  fireEvent.click(files.getByRole("button", { name: "Mark src/forms/serialize.test.ts as read" }));
  await screen.findByText("1 of 4 read");
  expect(files.getByRole("button", { name: /^src\/forms\/serialize\.ts/, expanded: true })).toBeTruthy();
  fireEvent.click(files.getByRole("button", { name: `Mark ${PATH} as read` }));
  expect(await files.findByText("This file changed while you looked at it.")).toBeTruthy();
  expect(screen.getByText("1 of 4 read")).toBeTruthy();
});

it("opens a huge file in parts", async () => {
  const patch = "@@ -0,0 +1,5000 @@\n" + Array.from({ length: 5000 }, (_, i) => `+line ${i + 1}`).join("\n");
  setup({ filePatch: async () => ({ patch, since: false, cut: true }) });
  await open(PATH);
  const more = await screen.findByRole("button", { name: "Show more lines (4601 left)" });
  expect(screen.queryByText("line 401")).toBeNull();
  fireEvent.click(more);
  expect(screen.getByText("line 401")).toBeTruthy();
  expect(screen.getByText("Only the beginning of this large file is shown.")).toBeTruthy();
});

it("draws a change with thousands of files in parts, and still reaches the next unread one", async () => {
  const files = Array.from({ length: 1500 }, (_, i) => ({ ...SAMPLE_CHANGES.files[3]!, path: `f${String(i).padStart(4, "0")}.ts`, stamp: "s" }));
  localStorage.setItem("harness.changes.t1", JSON.stringify({ seen: Object.fromEntries(files.slice(1, 700).map((file) => [file.path, "s"])), comments: [], round: 0 }));
  setup({ threadChanges: async () => ({ ...SAMPLE_CHANGES, files }) });
  expect(await screen.findByRole("button", { name: "Show more files (1400 left)" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Mark f0000.ts as read" }));
  expect(await screen.findByRole("button", { name: /^f0700\.ts/, expanded: true })).toBeTruthy();
});

it("merges exactly the version on the screen, and not over unsent comments", async () => {
  const gitMerge = vi.fn(async () => undefined);
  setup({ gitProject: project({}), gitMerge });
  const merge = await screen.findByRole("button", { name: "Merge…" });
  fireEvent.change(screen.getByLabelText("Comment on the whole change"), { target: { value: "Wait" } });
  expect(merge.hasAttribute("disabled")).toBe(true);
  fireEvent.change(screen.getByLabelText("Comment on the whole change"), { target: { value: "" } });
  fireEvent.click(merge);
  expect(gitMerge).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Merge into main" }));
  expect(await screen.findByText("#7 is merged into main.")).toBeTruthy();
  expect(gitMerge).toHaveBeenCalledExactlyOnceWith("t1", { repository: "org/app", number: 7, base: "main", head: SAMPLE_CHANGES.head });
});

it("sees a push that happened outside the app when the user refreshes", async () => {
  const gitProject = project({ head: "0".repeat(40) });
  const { ui, rerender } = setup({ threadChanges: async () => ({ ...SAMPLE_CHANGES }), gitProject, gitMerge: async () => undefined });
  await screen.findByRole("button", { name: "Ask the agent to push" });
  gitProject.mockResolvedValue({ repository: "org/app", branch: "fix", pulls: [pull] });
  rerender(ui({ revision: "2" }));
  expect(await screen.findByRole("button", { name: "Merge…" })).toBeTruthy();
});

it("says when the agent waits for an answer behind the review", async () => {
  const onAnswer = vi.fn();
  const { ui, rerender } = setup();
  rerender(ui({ busy: true, onAnswer }));
  fireEvent.click(await screen.findByRole("button", { name: "Go to the question" }));
  expect(onAnswer).toHaveBeenCalledOnce();
  expect(screen.queryByText(/The agent is working/)).toBeNull();
});

it("does not merge files the list leaves out", async () => {
  setup({ threadChanges: async () => ({ ...SAMPLE_CHANGES, whole: false }), gitProject: project({}), gitMerge: async () => undefined });
  expect((await screen.findByRole("button", { name: "Merge…" })).hasAttribute("disabled")).toBe(true);
  expect(screen.getByText(/Merge on GitHub instead/)).toBeTruthy();
});

it("asks the agent for what is missing before a merge", async () => {
  const first = setup({ gitProject: project({ head: "c".repeat(40) }), gitMerge: async () => undefined });
  fireEvent.click(await screen.findByRole("button", { name: "Ask the agent to push" }));
  await waitFor(() => expect(first.send).toHaveBeenCalledOnce());
  expect(screen.queryByRole("button", { name: /^Merge/ })).toBeNull();
  cleanup();
  const second = setup({ gitProject: project(null), gitMerge: async () => undefined });
  fireEvent.click(await screen.findByRole("button", { name: "Ask for a pull request" }));
  await waitFor(() => expect(second.send.mock.calls[0]![0]).toContain("create a pull request"));
});

it("offers no merge while the agent works", async () => {
  const gitProject = project({});
  const { rerender, ui } = setup({ gitProject, gitMerge: async () => undefined });
  await screen.findByRole("button", { name: "Merge…" });
  rerender(ui({ busy: true }));
  expect(screen.queryByRole("button", { name: "Merge…" })).toBeNull();
  expect(screen.getByText("The agent is working. The files may still change.")).toBeTruthy();
});

it("sends a general note without a list", () => {
  expect(reviewMessage([], "Looks good, but split it.")).toBe("I have reviewed your changes.\n\nLooks good, but split it.");
});
