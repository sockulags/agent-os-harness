import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Markdown } from "./components/markdown";
import type { Approval } from "./contracts/Approval";
import type { ThreadItem } from "./contracts/ThreadItem";
import { SAMPLE_THREAD } from "./fixtures/sample-thread";
import { markdownText } from "./lib/markdownText";
import { ThreadPage } from "./pages/ThreadPage";
import { itemText, threadEntries } from "./pages/threadSearch";
import { CHAT_OPENING, NEWS_OPENING, SCHEDULE_OPENING } from "./pages/projects/news";

const at = "2026-12-20T10:00:00Z";
const PAGE = 10;
const agent = (text: string): ThreadItem => ({ type: "agent", text, at, media: [], diffs: [] });
const user = (text: string): ThreadItem => ({ type: "user", text, at, attachments: [], steered: false });
const turn = (items: ThreadItem[]): ThreadItem => ({ type: "turn", summary: "Worked", items, seconds: 3, inputTokens: 1, outputTokens: 1 });
const card = (id: string, answer: string | null = null): Extract<ThreadItem, { type: "card" }> => ({
  type: "card", id, question: `Which ${id}?`, options: ["Red", "Blue"], answer, dismissed: false, at, recommended: "Red", steps: [], auto: false,
});

function open(items: ThreadItem[], historyPageSize = PAGE, id = "find") {
  const page = (rows: ThreadItem[]) => <ThreadPage
    view={{ ...SAMPLE_THREAD, historyPageSize, meta: { ...SAMPLE_THREAD.meta, id }, items: rows, workers: [], plan: [], subagents: [], turnRunning: false }}
    onSend={vi.fn()} onAttach={vi.fn()} onDismiss={vi.fn()} onStop={vi.fn()} media={{ src: vi.fn(() => ""), open: vi.fn(), reveal: vi.fn(), previewHtml: vi.fn() }}
    onSteer={vi.fn()} onUnqueue={vi.fn()} onAnswer={vi.fn()} onStopWorker={vi.fn()} onUndoSetting={vi.fn()} error={null} choice={null} onChoice={vi.fn()} />;
  const result = render(page(items));
  const drawn = () => [...result.container.querySelectorAll<HTMLElement>("[data-thread-entry]")];
  return {
    ...result, drawn, refresh: (rows: ThreadItem[]) => result.rerender(page(rows)),
    hit: () => result.container.querySelector<HTMLElement>("[data-thread-match]"),
    find() {
      fireEvent.keyDown(document.body, { ctrlKey: true, key: "f" });
      return screen.getByRole("textbox", { name: "Search messages" });
    },
  };
}
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

/** What the page shows, without the names of its buttons. */
function shown(element: Element) {
  const copy = element.cloneNode(true) as Element;
  for (const button of copy.querySelectorAll("button")) if (!button.closest("[data-kind=media], [data-kind=news]")) button.remove();
  return copy.textContent!.replace(/\s+/g, "").toLowerCase();
}

const MESSAGES = [
  "Plain words, 2 * 3 * 4, snake_case_name and a_b.",
  "## A **bold** title ##\n\nThe *slanted*, __strong__, _soft_ and ***both*** words, ~~gone~~.\nNext line\\\nafter a break",
  "- one `code()` and [a link](https://example.com/a_(b) \"title\")\n- [x] done **now**\n  - nested [`file.ts`](src/file.ts)\n\n1. first\n2) second",
  "> quoted **text**\n> more\n\n---\n\nSetext\n======\n\nafter &amp; &lt;tag&gt; &#35; \\*kept\\* <https://example.com/x_y_z>",
  "```ts src/a_b.ts\nconst a = \"**not bold**\";\n\n  indented `tick`\n```\n\n~~~\nno language\n~~~",
  "Intro:\n\n    indented code * here *\n    more\n\nafter",
  "| Name | Value |\n| --- | :-: |\n| `a` | **1** |\n| b_c_d | 2 |\n\nafter",
  "![picture words](a.png) and `C:\\Users\\me\\deep\\file.ts` and ``a ` b`` and <b>raw</b>",
  "See [the docs][ref] and [ref], not [this] or [x](y z).\n\n[ref]: https://example.com",
  "1. step\n\n   ```sh\n   npm test\n   ```\n\n   after the block\n\n2. next `src/**/*.ts` and **bold with `code * x` inside**",
  "Costs at most\n30. That is all (~28M) and (~27M) <me@example.com>\n\n> ```js\n> let a;\n> ```\n\n[![badge][img]][site]\n\n[img]: a.png\n[site]: https://example.com",
  "Unclosed ** here and ` there and [ too\n\n**bold\nover lines** (*a*, *b*)",
];

describe("text of a message", () => {
  it.each(MESSAGES)("matches what is drawn: %j", (source) => {
    const { container } = render(<Markdown text={source} />);
    const found = markdownText(source);
    expect(found.text.replace(/\s+/g, "").toLowerCase()).toBe(shown(container));
    expect(found.code).toBe(container.querySelector("[data-kind=code]") !== null);
  });

  it("reads a long message with unclosed marks in a moment", () => {
    // Quadratic work here would take minutes, past the test's own time limit.
    for (const mark of ["**a ", "`a ", "``a `", "[a", "_a ", "~a ", "<https:", "![a](", "* "]) markdownText(mark.repeat(5000));
  });
});

const approval: Approval = { action: "command", subject: "git push --force", effects: ["forcePush"], why: { type: "category", category: "forcePush" }, purpose: "update the branch" };
const EVERY: ThreadItem[] = [
  user("A question"), { type: "stage", run: "r", journey: "j", stage: "s" }, agent("A **reply**"),
  { type: "aside", worker: "w", question: "Aside?", answer: "An `answer`", at },
  { type: "render", id: "chart", title: "A chart", height: 200, at },
  user(`${CHAT_OPENING}\n\nDo this`), user(`${SCHEDULE_OPENING}\n\nEach morning\nlook around`),
  user(`${NEWS_OPENING}\n\n- "Fix login" (t-1) finished:\n<reply>\nAll good\n</reply>\n\nFor the agent.`),
  turn([{ type: "thought", text: "**Checking** the `form`" }, { type: "activity", summary: "Read", steps: [
    { type: "tool", id: "1", title: "Read src/a.ts", kind: "read", status: "completed", diffs: [] },
    { type: "harnessTool", tool: "start_worker", arguments: "{\"role\":\"builder\"}", result: "started" },
  ] }, { type: "gate", rule: "r", subject: "edit a.ts", decision: "allowed", reason: "fine" },
  { type: "gate", rule: "r", subject: "edit b.ts", decision: "refused", reason: "Outside the plan" }, agent("Inside")]),
  { type: "gate", rule: "r", subject: "run c", decision: "refused", reason: "This run has not begun. Read first." },
  { type: "setting", change: { id: 1, key: "threads.followUp", before: null, after: "\"steer\"", reason: null, undoes: null } as never, undoneBy: 2 },
  { type: "error", message: "It broke\nbadly" }, card("colour", "Red"),
  { ...card("plan", "Run it"), steps: ["Builder (Codex): move the check", "Look at it"] },
  { ...card("leave", "Allow"), options: ["Allow", "Refuse"], approval },
  card("shade"), { ...card("plan2"), options: ["Run it"], steps: ["Builder (Codex): move the check"] },
  { type: "agentChanged", from: "claude", to: "codex" }, { type: "compacted", provider: "claude", auto: true }, { type: "turnEnded", stopReason: "cancelled" },
  { ...agent("With files"), media: [{ folder: null, files: [{ path: "/a/notes.pdf", kind: "file", bytes: 2048 } as never], total: 0 }], diffs: [{ path: "src/a.ts", added: 2, removed: 1, patch: "@@ -1 +1 @@\n-old\n+new" }] } as ThreadItem,
];

it("lists the same entries as the page draws, each with its words", () => {
  const { drawn } = open(EVERY, 100);
  const entries = threadEntries(EVERY);
  expect(entries.map(({ kind }) => kind)).toEqual(drawn().map((element) => element.dataset.threadEntry));
  for (const [index, element] of drawn().entries()) {
    const { item } = entries[index]!;
    // An open question has more buttons than words; its own words are checked below.
    if (item.type === "card") continue;
    expect(itemText(item).replace(/\s+/g, "")).toBe(shown(element));
  }
  expect(itemText(card("shade"))).toBe("which shade?\nred\nblue");
  const plan = entries.find(({ item }) => item.type === "card" && item.id === "plan")!;
  expect(itemText(plan.item)).toContain("move the check\nbuilder · codex\nlook at it\nyou approved the plan");
});

describe("find in a long thread", () => {
  const long = Array.from({ length: 200 }, (_, turnAt) => [user(`Ask ${turnAt}`), turn([{ type: "tool", id: String(turnAt), title: `Step ${turnAt}.`, kind: "read", status: "completed", diffs: [] }]), agent(`Reply **number** ${turnAt}.`)]).flat();
  const rows = (container: HTMLElement) => container.querySelectorAll("[data-kind=user],[data-kind=turn],[data-kind=agent]").length;

  it("draws at most one page for opening, typing, stepping, wrapping and closing", () => {
    const { container, find, hit } = open(long);
    let most = rows(container);
    const seen = () => { most = Math.max(most, rows(container)); };
    const observer = new MutationObserver(seen);
    observer.observe(container, { childList: true, subtree: true });
    const field = find();
    seen();
    for (const text of ["r", "re", "reply number"]) { type(field, text); seen(); }
    expect(screen.getByText("1 of 200")).toBeTruthy();
    expect(hit()?.textContent).toContain("Reply number 0.");
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    seen();
    expect(hit()?.textContent).toContain("Reply number 199.");
    for (let step = 0; step < 12; step++) { fireEvent.keyDown(field, { key: "Enter" }); seen(); }
    expect(hit()?.textContent).toContain("Reply number 11.");
    fireEvent.keyDown(field, { key: "Escape" });
    seen();
    observer.disconnect();
    expect(most).toBeLessThanOrEqual(PAGE);
  });

  it("stays at the hit when it closes, with the rows around it and the way to the end", () => {
    const { container, find, drawn, hit } = open(long);
    type(find(), "reply number 180.");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(hit()).toBeNull();
    const texts = () => drawn().map((element) => element.textContent);
    expect(texts().some((text) => text?.includes("Reply number 180."))).toBe(true);
    expect(texts().some((text) => text?.includes("Reply number 199."))).toBe(false);
    const before = rows(container);
    press("Show earlier messages");
    press("Show later messages");
    expect(rows(container)).toBe(before + 2 * PAGE);
    expect(texts().some((text) => text?.includes("Reply number 180."))).toBe(true);
    for (let page = 0; screen.queryByRole("button", { name: "Show later messages" }); page++) {
      expect(page).toBeLessThan(10);
      press("Show later messages");
    }
    expect(texts().at(-1)).toContain("Reply number 199.");
  });

  it("opens again at the same rows, not with everything after them", () => {
    const first = open(long);
    type(first.find(), "reply number 50.");
    localStorage.setItem("harness.thread.find.top", "300");
    first.unmount();
    const { container, drawn } = open(long);
    expect(rows(container)).toBe(PAGE);
    expect(drawn().some((element) => element.textContent?.includes("Reply number 50."))).toBe(true);
  });

  it("keeps the hit and its count while messages arrive, and does not pull the reader back to it", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    try {
      const { container, find, hit, refresh } = open(long);
      const field = find();
      type(field, "number 7");
      expect(screen.getByText("1 of 11")).toBeTruthy();
      fireEvent.keyDown(field, { key: "Enter" });
      expect(hit()?.textContent).toContain("Reply number 70.");
      scroll.mockClear();
      refresh([...long, agent("Reply number 7 again")]);
      expect(screen.getByText("2 of 12")).toBeTruthy();
      expect(hit()?.textContent).toContain("Reply number 70.");
      expect(scroll).not.toHaveBeenCalled();
      expect(rows(container)).toBe(PAGE);
    } finally { delete (Element.prototype as Partial<Element>).scrollIntoView; }
  });

  it("opens the fold around a hit in a turn that was not drawn", () => {
    const { find, hit } = open(long);
    type(find(), "step 42.");
    expect(screen.getByText("1 of 1")).toBeTruthy();
    expect(hit()?.dataset.kind).toBe("tool");
    expect(hit()?.closest("details")?.open).toBe(true);
  });

  it("finds a bookmark, a question and code far back by their filter", () => {
    const items = [...long];
    items[5] = agent("```ts\nlet a;\n```");
    items[8] = card("early", "Red");
    items[11] = agent("Remember this");
    const first = open(items, items.length);
    const message = screen.getByText("Remember this").closest("[data-kind=agent]")!;
    fireEvent.click(message.querySelector("[aria-label='Bookmark message']")!);
    first.unmount();
    const { find, hit } = open(items);
    find();
    for (const [filter, words] of [["Code", "let a;"], ["Questions", "Which early?"], ["Decisions", "Which early?"], ["Bookmarks", "Remember this"]]) {
      type(screen.getByRole("combobox", { name: "Filter thread" }), filter!);
      expect(screen.getByText("1 of 1")).toBeTruthy();
      expect(hit()?.textContent).toContain(words);
    }
  });

  it("goes to what is new since the last visit, also after find went elsewhere", () => {
    localStorage.setItem("harness.thread.find.seen", "2026-12-20T09:00:00Z");
    const old = long.map((item) => "at" in item ? { ...item, at: "2026-12-20T08:00:00Z" } : item) as ThreadItem[];
    const { container, find } = open([...old, agent("New one"), agent("New two")]);
    type(find(), "reply number 50.");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByText("New one")).toBeNull();
    press("2 new since your last visit");
    expect(screen.getByText("New one")).toBeTruthy();
    expect(rows(container)).toBeLessThanOrEqual(PAGE);
  });
});
