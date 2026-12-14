import { api } from "./fixtures/threadApi";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Api } from "./api";
import { App } from "./App";
import type { ThreadItem } from "./contracts/ThreadItem";
import type { ThreadView } from "./contracts/ThreadView";
import { sampleListFolders } from "./fixtures/sample-folders";
import { SAMPLE_MEDIA_THREAD, SAMPLE_SHOTS } from "./fixtures/sample-media";
import { SAMPLE_CHOICES, SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";

const thread = { kind: "thread", id: SAMPLE_META.id } as const;

afterEach(cleanup);

describe("thread view", () => {
  it("accepts a follow-up draft before the checkout exists and carries it into the thread", async () => {
    let finish!: (id: string) => void;
    const startThread = vi.fn(() => new Promise<string>(resolve => { finish = resolve; }));
    render(<App api={api(SAMPLE_THREAD, { startThread })} />);
    fireEvent.change(await screen.findByLabelText("Message"), { target: { value: "Prepare this checkout" } });
    const start = screen.getByRole("button", { name: "Start thread" });
    await waitFor(() => expect(start.hasAttribute("disabled")).toBe(false));
    fireEvent.click(start);
    expect(screen.getByText("Starting thread…")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Follow-up draft"), { target: { value: "Also check the tests" } });
    await act(async () => finish(SAMPLE_META.id));
    await screen.findByRole("button", { name: "Details" });
    const box = screen.getByLabelText("Message") as HTMLTextAreaElement;
    expect(box.value).toBe("Also check the tests");
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: "" } });
    expect(startThread).toHaveBeenCalledTimes(1);
  });

  it("keeps both drafts editable when checkout fails", async () => {
    let reject!: (error: Error) => void;
    const startThread = () => new Promise<string>((_, fail) => { reject = fail; });
    render(<App api={api(SAMPLE_THREAD, { startThread })} />);
    fireEvent.change(await screen.findByLabelText("Message"), { target: { value: "First request" } });
    const start = screen.getByRole("button", { name: "Start thread" });
    await waitFor(() => expect(start.hasAttribute("disabled")).toBe(false));
    fireEvent.click(start);
    fireEvent.change(screen.getByLabelText("Follow-up draft"), { target: { value: "Queued" } });
    fireEvent.click(screen.getByRole("button", { name: "Send follow-up" }));
    fireEvent.change(screen.getByLabelText("Follow-up draft"), { target: { value: "More detail" } });
    await act(async () => reject(new Error("Checkout failed")));
    expect(screen.getByDisplayValue("First request")).toBeTruthy();
    expect((screen.getByLabelText("Follow-up draft") as HTMLTextAreaElement).value).toBe("Queued\n\nMore detail");
    expect(screen.getByText("Checkout failed")).toBeTruthy();
  });

  it("sends follow-ups in order only after the new thread has an id", async () => {
    let finish!: (id: string) => void;
    const startThread = () => new Promise<string>(resolve => { finish = resolve; });
    const sendMessage = vi.fn(async () => {});
    render(<App api={api(SAMPLE_THREAD, { startThread, sendMessage })} />);
    fireEvent.change(await screen.findByLabelText("Message"), { target: { value: "Start" } });
    const start = screen.getByRole("button", { name: "Start thread" });
    await waitFor(() => expect(start.hasAttribute("disabled")).toBe(false));
    fireEvent.click(start);
    const box = screen.getByLabelText("Follow-up draft");
    for (const value of ["First", "Second"]) {
      fireEvent.change(box, { target: { value } });
      fireEvent.keyDown(box, { key: "Enter", ctrlKey: value === "Second" });
    }
    expect(sendMessage).not.toHaveBeenCalled();
    await act(async () => finish(SAMPLE_META.id));
    expect(sendMessage.mock.calls).toEqual([
      [SAMPLE_META.id, "First", [], false],
      [SAMPLE_META.id, "Second", [], true],
    ]);
  });

  it("keeps details closed by default and pauses the entire thread from Stop", async () => {
    const pauseThread = vi.fn(async () => {});
    const calls = api(SAMPLE_THREAD, { pauseThread });
    render(<App api={calls} initial={thread} />);
    const details = await screen.findByRole("button", { name: "Details" });
    expect(details.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(details);
    expect(details.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(pauseThread).toHaveBeenCalledWith(SAMPLE_META.id);
    expect(calls.stopTurn).not.toHaveBeenCalled();
  });

  it("pins a live visual without remounting it, restores the open worker and clears the pin on thread change", async () => {
    const items: ThreadItem[] = [
      { type: "render", id: "forecast", title: "Sales by month", height: 320, at: SAMPLE_META.createdAt },
    ];
    const next = { ...SAMPLE_META, id: "another-thread", title: "Another project" };
    const calls = api(SAMPLE_THREAD, {
      listThreads: async () => [SAMPLE_META, next].map((meta) => ({
        meta, status: "done" as const, questions: 0, lastActivity: meta.createdAt, older: false,
      })),
      threadView: async (id) => ({ ...SAMPLE_THREAD, items, meta: id === next.id ? next : SAMPLE_META }),
    });
    render(<App api={calls} initial={thread} />);
    const frame = await screen.findByTitle("Sales by month");
    fireEvent.click(screen.getByRole("button", { name: "Show builder w1 on codex" }));
    fireEvent.click(screen.getByRole("button", { name: "Pin visual" }));
    expect(screen.getByRole("complementary", { name: "Pinned visual" })).toBeTruthy();
    expect(screen.getByTitle("Sales by month")).toBe(frame);
    fireEvent.click(screen.getByRole("button", { name: "Show work" }));
    expect(screen.queryByRole("complementary", { name: "Pinned visual" })).toBeNull();
    expect(screen.getByRole("button", { name: "Hide builder w1 on codex" })).toBeTruthy();
    expect(screen.getByTitle("Sales by month")).toBe(frame);
    fireEvent.click(screen.getByRole("button", { name: "Pin visual" }));
    fireEvent.click(screen.getByRole("button", { name: next.title }));
    await screen.findByRole("heading", { name: next.title });
    expect(screen.queryByRole("complementary", { name: "Pinned visual" })).toBeNull();
    expect(screen.getByRole("button", { name: "Pin visual" })).toBeTruthy();
  });

  it("reopens a stored visual reply and forwards its errors under the active thread and render IDs", async () => {
    const renderLog = vi.fn(async () => undefined);
    const items: ThreadItem[] = [
      { type: "render", id: "forecast", title: "Sales by month", height: 320, at: SAMPLE_META.createdAt },
      { type: "agent", text: "Sales rose.", media: [], diffs: [], at: SAMPLE_META.createdAt },
    ];
    render(<App api={api({ ...SAMPLE_THREAD, items }, { renderLog })} initial={thread} />);
    const frame = await screen.findByTitle("Sales by month") as HTMLIFrameElement;
    expect(frame.src).toBe("render://localhost/forecast");
    expect(frame.compareDocumentPosition(screen.getByText("Sales rose.")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent(window, new MessageEvent("message", { source: frame.contentWindow, data: { type: "error", message: "Bad label" } }));
    expect(renderLog).toHaveBeenCalledExactlyOnceWith(SAMPLE_META.id, "forecast", ["Bad label"]);
  });

  it("says in plain words what kind of work runs, folded tool calls and gate refusals", async () => {
    render(<App api={api()} initial={thread} />);

    // The header is only the title; where the work stands, in plain words and in the beta's own names, is a hover away.
    const title = await screen.findByRole("heading", { name: SAMPLE_META.title });
    expect(title.getAttribute("title")).toContain("Bug fix · working (run lost-postcode, it-is-broken, runtime-forensics)");
    const tools = document.querySelectorAll('[data-kind="tool"]');
    expect(tools).toHaveLength(2);
    expect(tools[0]?.textContent).toBe("readRead src/forms/address.tscompleted");
    const refusal = screen.getByRole("note", { name: "Gate refused" });
    expect(within(refusal).getByText(/This run has not begun/)).toBeTruthy();
    // The task list sits folded at the foot of the work card.
    const tasks = screen.getByRole("group", { name: "Task list" });
    // The playbook is a label, the steps are rows with a dot each.
    fireEvent.click(within(tasks).getByRole("button", { name: "Task list · 1 of 3 steps done" }));
    expect(tasks.querySelectorAll("li")).toHaveLength(3);
    expect(tasks.querySelector('[data-status="inProgress"]')?.textContent).toContain("Find where it is dropped");
    expect(screen.getByText(/The postcode is dropped in serialize/)).toBeTruthy();
  });

  it("folds a finished turn under one line, and its steps into activity lines that open", async () => {
    render(<App api={api()} initial={thread} />);

    const turn = (await screen.findByText(/^read 1 file · 1 search · read_playbook · begin_stage/)).closest("details");
    expect(turn?.dataset.kind).toBe("turn");
    expect(turn?.open).toBe(false);
    // The turn's last message stays outside the fold.
    expect(turn?.textContent).not.toContain("The postcode is dropped");

    const lines = await screen.findAllByText("read 1 file · 1 search · thought");
    const activity = lines[0]?.closest("details");
    expect(activity?.open).toBe(false);
    fireEvent.click(lines[0] as HTMLElement);
    expect(activity?.open).toBe(true);
    expect(within(activity as HTMLElement).getByText("grep -n postcode src/forms")).toBeTruthy();
    // Harness calls read as their values, not as JSON.
    expect(screen.getByText("read_playbook playbooks/investigation.md")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Model" }).textContent).toBe("Claude · Opus 5.5");
    expect(screen.getByRole("button", { name: "Trust" }).getAttribute("title")).toContain("asks only before merge");
    expect(screen.getByRole("heading", { name: SAMPLE_META.title }).getAttribute("title")).toMatch(/^C:\\code\\e-forms · 18.2k in \/ 940 out · /);
    // The project stays accessible without a second visible line.
    const section = screen.getByRole("region", { name: "In progress" });
    expect(within(section).getByRole("button", { name: SAMPLE_META.title }).getAttribute("aria-current")).toBe("true");
    expect(within(section).getByText("e-forms")).toBeTruthy();
  });

  it("shows each worker as a quiet step beside the chat that opens its own transcript", async () => {
    render(<App api={api()} initial={thread} />);

    const workers = await screen.findByRole("region", { name: "Workers" });
    expect(workers.textContent).toContain("1 of 2 workers done");
    expect(within(workers).getByRole("list", { name: "Helpers" }).textContent).toContain("Map the address form");
    const rows = within(workers).getAllByRole("listitem").filter((row) => row.dataset.kind !== "subagent");
    expect(rows).toHaveLength(2);
    // The main agent's own helper shows beside the workers.
    expect(workers.querySelector('[data-kind="subagent"]')?.textContent).toContain("Map the address form");
    expect(rows[0]?.textContent).toContain("Fix the form and add a test");
    expect(rows[0]?.textContent).toContain("builder · Codex");
    expect(rows[0]?.textContent).toContain("· done");
    expect(rows[0]?.textContent).toContain("gpt-5.5-codex");
    expect(within(rows[0] as HTMLElement).getByRole("img", { name: "done" })).toBeTruthy();
    expect(rows[1]?.textContent).toContain("Review the fix");
    // Spec 72: a worker without a set model shows its provider as people read it.
    expect(rows[1]?.textContent).toContain("Claude");
    expect(within(rows[1] as HTMLElement).getByRole("img", { name: "working" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: /Transcript of/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show builder w1 on codex" }));
    fireEvent.click(screen.getByRole("button", { name: "Show the change · 2 files" }));
    const transcript = screen.getByRole("region", { name: "Transcript of builder w1 on codex" });
    expect(within(transcript).getByText("pnpm test serialize")).toBeTruthy();
    expect(within(transcript).getByText("src/forms/serialize.test.ts")).toBeTruthy();
    expect(within(transcript).getByText("codex · 9,400 in / 610 out")).toBeTruthy();
    // The worker's tool calls stay out of the main agent's transcript.
    expect(document.querySelectorAll('[data-kind="tool"]')).toHaveLength(4);

    fireEvent.click(screen.getByRole("button", { name: "Hide builder w1 on codex" }));
    expect(screen.queryByRole("region", { name: /Transcript of/ })).toBeNull();
  });

  it("stops a running worker from its step, and offers no stop for a finished one", async () => {
    const calls = api();
    render(<App api={calls} initial={thread} />);

    await screen.findByRole("region", { name: "Workers" });
    fireEvent.click(screen.getByRole("button", { name: "Show builder w1 on codex" }));
    expect(screen.queryByRole("button", { name: "Stop builder w1 on codex" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show reviewer w2 on claude" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop reviewer w2 on claude" }));
    expect(calls.stopWorker).toHaveBeenCalledWith(SAMPLE_META.id, "w2");
  });

  it("puts the steps of one issue under it, with a check once every step is done", async () => {
    const [builder, reviewer] = SAMPLE_THREAD.workers;
    if (!builder || !reviewer) throw new Error("two workers");
    const workers = [
      { ...builder, id: "w1", group: "#12 Save the draft" },
      { ...reviewer, id: "w2", state: "done" as const, group: "#12 Save the draft" },
      { ...builder, id: "w3", state: "queued" as const, title: "Add the export", group: "#13 Export" },
    ];
    render(<App api={api({ ...SAMPLE_THREAD, workers })} initial={thread} />);

    const card = await screen.findByRole("region", { name: "Workers" });
    expect(card.textContent).toContain("1 of 2 parts done");
    const issue = within(card).getByRole("button", { name: /#12 Save the draft/ });
    expect(within(issue).getByRole("img", { name: "done" })).toBeTruthy();
    // A finished issue starts folded; its steps open under it.
    expect(issue.getAttribute("aria-expanded")).toBe("false");
    expect(within(card).queryByRole("button", { name: "Show builder w1 on codex" })).toBeNull();
    fireEvent.click(issue);
    expect(within(card).getByRole("button", { name: "Show builder w1 on codex" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Show reviewer w2 on claude" })).toBeTruthy();
    const next = within(card).getByRole("button", { name: /#13 Export/ });
    expect(within(next).getByRole("img", { name: "not started" })).toBeTruthy();
  });

  it("folds the card into a chip that drops it down over the chat", async () => {
    render(<App api={api()} initial={thread} />);

    await screen.findAllByRole("region", { name: "Workers" });
    expect(screen.getAllByRole("region", { name: "Workers" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Work overview, 1 of 2 workers done" }));
    const dropped = await screen.findByRole("dialog");
    expect(within(dropped).getByRole("region", { name: "Workers" })).toBeTruthy();
    expect(within(dropped).getByRole("button", { name: "Show builder w1 on codex" })).toBeTruthy();
  });

  it("keeps a failed worker visible in the compact overview beyond the first four rows", async () => {
    const [builder] = SAMPLE_THREAD.workers;
    if (!builder) throw new Error("expected a builder");
    const workers = Array.from({ length: 5 }, (_, i) => ({ ...builder, id: `w${i}` }));
    workers.push({ ...builder, id: "final", state: "failed" });
    render(<App api={api({ ...SAMPLE_THREAD, workers })} initial={thread} />);

    fireEvent.click(await screen.findByRole("button", { name: "Work overview, 5 of 6 workers done, worker failed" }));
    const dropped = await screen.findByRole("dialog");
    expect(within(dropped).getByRole("button", { name: "Show builder final on codex" })).toBeTruthy();
  });

  it("shows a setting the agent changed, with its reason, and undoes it", async () => {
    const calls = api();
    render(<App api={calls} initial={thread} />);

    const line = await screen.findByRole("note", { name: "Setting checks.commands.forms changed" });
    // Spec 72: the setting reads as words, with the key on hover.
    expect(line.textContent).toContain("Checks · Commands · Forms");
    expect(within(line).getByText("The forms tests are the check for this kind of bug.")).toBeTruthy();
    expect(line.textContent).toContain("unset → pnpm test forms");
    fireEvent.click(within(line).getByRole("button", { name: "Undo" }));
    expect(calls.undoSetting).toHaveBeenCalledWith(SAMPLE_META.id, 4);
  });

  it("offers no Undo on a change that was undone, and says what the undo did", async () => {
    const undone = SAMPLE_THREAD.items.flatMap((item): ThreadItem[] =>
      item.type === "setting"
        ? [
            { ...item, undoneBy: 5 },
            { ...item, change: { ...item.change, id: 5, before: item.change.after, after: null, undoes: 4 }, undoneBy: null },
          ]
        : [item],
    );
    render(<App api={api({ ...SAMPLE_THREAD, items: undone })} initial={thread} />);

    const [first, second] = await screen.findAllByRole("note", { name: "Setting checks.commands.forms changed" });
    if (!first || !second) throw new Error("two setting lines");
    expect(within(first).queryByRole("button", { name: "Undo" })).toBeNull();
    expect(within(first).getByText("undone")).toBeTruthy();
    expect(second.textContent).toContain("Undid change 4");
    expect(second.textContent).toContain("is unset again");
    expect(within(second).queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("shows no work card in a thread without workers or a task list", async () => {
    render(<App api={api({ ...SAMPLE_THREAD, workers: [], plan: [], subagents: [] })} initial={thread} />);

    await screen.findByRole("heading", { name: SAMPLE_META.title });
    expect(screen.queryByRole("region", { name: "Workers" })).toBeNull();
  });

  it("shows the task list open in the card before any worker starts", async () => {
    render(<App api={api({ ...SAMPLE_THREAD, workers: [], subagents: [] })} initial={thread} />);

    const card = await screen.findByRole("region", { name: "Workers" });
    expect(within(card).getByRole("group", { name: "Task list" }).querySelectorAll("li")).toHaveLength(3);
    expect(card.textContent).toContain("1 of 3 steps done");
  });

  it("opens a waiting worker's question directly and keeps its draft during streaming", async () => {
    const question: ThreadItem = { type: "card", id: "worker-card", question: "Which test?", options: [], answer: null, dismissed: false, at: SAMPLE_META.createdAt, recommended: null, steps: [], auto: false };
    const workers = SAMPLE_THREAD.workers.map(worker => worker.id === "w2" ? {
      ...worker, items: [{ type: "activity", summary: "Checking", steps: [question] } satisfies ThreadItem],
    } : worker);
    const live = vi.fn<Api["onThreadLive"]>(() => () => undefined);
    const calls = api({ ...SAMPLE_THREAD, workers }, { onThreadLive: live });
    render(<App api={calls} initial={thread} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show reviewer w2 on claude" }));
    const answer = screen.getByRole("textbox", { name: "Your answer" });
    fireEvent.change(answer, { target: { value: "Address" } });
    act(() => live.mock.calls.at(-1)?.[0]({ id: SAMPLE_META.id, live: { text: "Still checking", thought: false } }));
    expect(screen.getByText("Still checking")).toBeTruthy();
    expect(screen.getByDisplayValue("Address")).toBe(answer);
    const worker = within(screen.getByRole("region", { name: "Workers" }));
    fireEvent.click(worker.getByRole("button", { name: "Decide later" }));
    fireEvent.click(screen.getByRole("button", { name: "Hide reviewer w2 on claude" }));
    fireEvent.click(screen.getByRole("button", { name: "Show reviewer w2 on claude" }));
    fireEvent.click(screen.getByRole("button", { name: /Deferred · Which test/ }));
    expect(screen.getByDisplayValue("Address")).toBeTruthy();
    expect(calls.answerCard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));
    expect(calls.answerCard).toHaveBeenCalledExactlyOnceWith(SAMPLE_META.id, "worker-card", "Address");
  });

  it("keeps a deferred answer with its question when the turn folds and another question appears", async () => {
    const card = { type: "card" as const, id: "card-9", question: "Which issue?", options: [], answer: null, dismissed: false, at: "2026-12-10T14:02:00.000Z", recommended: null, steps: [], auto: false };
    const changed = vi.fn<Api["onThreadChanged"]>(() => () => undefined);
    const reply: ThreadItem = { type: "agent", text: "Working", media: [], diffs: [], at: SAMPLE_META.createdAt };
    const view = { ...SAMPLE_THREAD, items: [reply, card] };
    const calls = api(view, { onThreadChanged: changed });
    render(<App api={calls} initial={thread} />);

    const group = await screen.findByRole("group", { name: "Question for you" });
    fireEvent.change(within(group).getByLabelText("Your answer"), { target: { value: "#14" } });
    fireEvent.click(within(group).getByRole("button", { name: "Decide later" }));
    expect(calls.answerCard).not.toHaveBeenCalled();
    calls.threadView = async () => ({ ...view, turnRunning: false, items: [card, reply, { type: "turnEnded", stopReason: "end_turn" }] });
    await act(async () => changed.mock.calls.at(-1)?.[0](SAMPLE_META.id));
    fireEvent.click(screen.getByRole("button", { name: /Deferred · Which issue/ }));
    const restored = screen.getByDisplayValue("#14");
    calls.threadView = async () => ({ ...view, items: [{ ...card, id: "another-card", question: "Which test?" }, card] });
    await act(async () => changed.mock.calls.at(-1)?.[0](SAMPLE_META.id));
    const [other, original] = screen.getAllByRole("group", { name: "Question for you" });
    if (!other || !original) throw new Error("Missing questions");
    expect(within(other).getByLabelText("Your answer").getAttribute("value")).toBe("");
    expect(within(original).getByLabelText("Your answer")).toBe(restored);
    fireEvent.click(within(original).getByRole("button", { name: "Answer" }));
    expect(calls.answerCard).toHaveBeenCalledWith(SAMPLE_META.id, "card-9", "#14");
  });

  it("opens the PR from Markdown and the review card in the system browser", async () => {
    const url = "https://github.com/example/project/pull/110";
    const blocked = { reason: "Pending", needsReview: true, worker: null, reviewState: null, pullRequest: url };
    const openWebLink = vi.fn(async () => undefined);
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false, run: { ...SAMPLE_THREAD.run, blocked },
      items: [{ type: "agent", text: "[**PR #110**](" + url + ")", media: [], diffs: [], at: SAMPLE_META.createdAt }],
    }, { openWebLink });
    render(<App api={calls} initial={thread} />);
    fireEvent.click(await screen.findByText("PR #110"));
    fireEvent.click(screen.getByRole("link", { name: "View PR" }));
    expect(openWebLink.mock.calls).toEqual([[url], [url]]);
  });

  it("offers a fresh review in the blocked thread and links to its PR", async () => {
    const blocked = {
      reason: "Independent review is missing.", needsReview: true, worker: null, reviewState: null,
      pullRequest: "https://github.com/example/project/pull/106",
    };
    const startReview = vi.fn(async () => undefined);
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false, run: { ...SAMPLE_THREAD.run, blocked } }, { startReview });
    render(<App api={calls} initial={thread} />);
    const panel = await screen.findByRole("status", { name: "Run blocked" });
    expect(panel.textContent).toContain("Waiting for review");
    expect(within(panel).getByRole("link", { name: "View PR" }).getAttribute("href")).toBe(blocked.pullRequest);
    fireEvent.click(within(panel).getByRole("button", { name: "Start review" }));
    expect(startReview).toHaveBeenCalledWith(SAMPLE_META.id);
    expect(calls.sendMessage).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Run again in a new thread" })).toBeNull();
  });

  it("refreshes a legacy review once on opening without replaying the old prompt", async () => {
    const blocked = {
      reason: "Recheck the current unit", needsReview: true, worker: "w2", reviewState: "done" as const,
      pullRequest: null, refreshReview: true,
    };
    const startReview = vi.fn(async () => undefined);
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false, run: { ...SAMPLE_THREAD.run, blocked } }, { startReview });
    const result = render(<App api={calls} initial={thread} />);
    await screen.findByRole("status", { name: "Run blocked" });
    result.rerender(<App api={calls} initial={thread} />);
    expect(startReview).toHaveBeenCalledExactlyOnceWith(SAMPLE_META.id);
    expect(screen.queryByText("Continue with findings")).toBeNull();
    expect(calls.sendMessage).not.toHaveBeenCalled();
  });

  it.each(["queued", "running"] as const)("shows a %s review with the reason work is blocked", async (reviewState) => {
    const blocked = { reason: "Check the change before release", needsReview: true, worker: "w2", reviewState, pullRequest: null };
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false, run: { ...SAMPLE_THREAD.run, blocked } });
    render(<App api={calls} initial={thread} />);
    const panel = within(await screen.findByRole("status", { name: "Run blocked" }));
    expect(panel.getByText(reviewState === "queued" ? "Independent review queued" : "Independent review in progress")).toBeTruthy();
    expect(panel.getByText(blocked.reason)).toBeTruthy();
    expect(panel.queryByRole("button", { name: "Start review" })).toBeNull();
  });

  it("keeps a blocked check separate from a returned review", async () => {
    const blocked = { reason: "Test server unavailable", needsReview: false, worker: null, reviewState: null, pullRequest: null };
    const view = { ...SAMPLE_THREAD, turnRunning: false };
    render(<App api={api({ ...view, run: { ...view.run, blocked } })} initial={thread} />);
    expect((await screen.findByRole("status", { name: "Run blocked" })).textContent).toContain("Test server unavailable");
    expect(screen.queryByText("Start review")).toBeNull();
    cleanup();
    const calls = api({ ...view, run: { ...view.run, blocked: { ...blocked, needsReview: true, worker: "w2", reviewState: "done", reason: "Check findings" } } });
    render(<App api={calls} initial={thread} />);
    const proceed = await screen.findByRole("button", { name: "Continue with findings" });
    expect(screen.getByText(/fix P1 and P2 findings and report P3 only/i)).toBeTruthy();
    fireEvent.click(proceed);
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, expect.stringContaining("report P3 only"), []);
  });

  it("keeps the message when all thread slots are occupied", async () => {
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false }, {
      sendMessage: async () => { throw new Error("All thread slots are busy."); },
    });
    render(<App api={calls} initial={thread} />);
    const composer = await screen.findByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    fireEvent.change(composer, { target: { value: "Keep my request" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("All thread slots are busy.");
    expect(composer.value).toBe("Keep my request");
    fireEvent.change(composer, { target: { value: "" } });
  });

  it("targets the selected running thread and identifies its isolated checkout", async () => {
    const second = { ...SAMPLE_META, id: "parallel", title: "Parallel investigation" };
    const calls = api(SAMPLE_THREAD, {
      listThreads: async () => [SAMPLE_META, second].map((meta) => ({
        meta, status: "running" as const, questions: 0, lastActivity: meta.createdAt, older: false,
      })),
      threadView: async (id) => id === second.id
        ? { ...SAMPLE_THREAD, meta: second, isolatedWorktree: true }
        : SAMPLE_THREAD,
    });
    render(<App api={calls} initial={thread} />);
    fireEvent.click(await screen.findByRole("button", { name: second.title }));
    expect(await screen.findByText("Separate worktree")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(calls.stopTurn).toHaveBeenCalledWith(second.id);
    fireEvent.click(screen.getByRole("button", { name: SAMPLE_META.title }));
    await screen.findByRole("heading", { name: SAMPLE_META.title });
    expect(screen.queryByText("Separate worktree")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(calls.stopTurn).toHaveBeenLastCalledWith(SAMPLE_META.id);
  });

  it("answers a waiting card and stops a running turn", async () => {
    const calls = api();
    render(<App api={calls} initial={thread} />);

    const card = await screen.findByRole("group", { name: "Question for you" });
    fireEvent.click(within(card).getByRole("button", { name: "Refuse" }));
    expect(calls.answerCard).toHaveBeenCalledWith(SAMPLE_META.id, "card-1", "Refuse");

    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(calls.stopTurn).toHaveBeenCalledWith(SAMPLE_THREAD.meta.id);
  });

  it("sends a message when no turn runs, and shows an answered card as answered", async () => {
    const idle: ThreadView = {
      ...SAMPLE_THREAD,
      turnRunning: false,
      items: SAMPLE_THREAD.items.map((item) => (item.type === "card" ? { ...item, answer: "Refuse" } : item)),
    };
    const calls = api(idle);
    render(<App api={calls} initial={thread} />);

    expect(await screen.findByText("You answered: Refuse")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Fix it then" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "Fix it then", []);
  });

  it("sends on Enter, keeps Shift+Enter for a new line, and lets a message wait while a turn runs", async () => {
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false });
    render(<App api={calls} initial={thread} />);
    const box = await screen.findByLabelText("Message");
    fireEvent.change(box, { target: { value: "First line" } });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(calls.sendMessage).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "First line", []);
    cleanup();

    const busy = api();
    render(<App api={busy} initial={thread} />);
    const running = await screen.findByLabelText("Message");
    fireEvent.change(running, { target: { value: "Also check the tests" } });
    fireEvent.keyDown(running, { key: "Enter" });
    expect(busy.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "Also check the tests", []);
    cleanup();

    render(<App api={api({ ...SAMPLE_THREAD, queued: ["Also check the tests"] })} initial={thread} />);
    const waiting = await screen.findByLabelText("Waiting message");
    expect(waiting.textContent).toContain("Sends when this turn ends");
  });

  it("changes the model and the trust level from the composer, for the next reply", async () => {
    const calls = api();
    render(<App api={calls} initial={thread} />);
    fireEvent.click(await screen.findByRole("button", { name: "Trust" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /Ask me/ }));
    expect(calls.changeChoice).toHaveBeenCalledWith(SAMPLE_META.id, expect.objectContaining({ trust: "ask" }));
  });

  it("shows an agent reply as Markdown with a code block named by its file", async () => {
    render(<App api={api()} initial={thread} />);
    const block = (await screen.findAllByRole("button", { name: "Copy" }))[0]?.closest('[data-kind="code"]') as HTMLElement;
    expect(within(block).getByText("src/forms/serialize.ts")).toBeTruthy();
    expect(within(block).getByText("diff")).toBeTruthy();
    expect(within(block).getByText(/name !== "promoCode"/).className).toContain("emerald");
    expect(screen.getByText("one").tagName).toBe("STRONG");
  });
});

describe("new thread", () => {
  afterEach(() => {
    localStorage.removeItem("harness.projectFolders");
    vi.unstubAllGlobals();
  });

  it("filters paths, selects by keyboard and preserves the draft on Escape", async () => {
    localStorage.setItem("harness.projectFolders", JSON.stringify(["C:\\code\\agent-os", "C:\\code\\e-forms"]));
    render(<App api={api()} />);
    const message = await screen.findByLabelText("Message");
    fireEvent.change(message, { target: { value: "Keep me" } });
    fireEvent.click(await screen.findByRole("button", { name: "Project: No project" }));
    const search = await screen.findByRole("combobox", { name: "Search projects" });
    fireEvent.change(search, { target: { value: "CODE/" } });
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "Enter" });
    const trigger = await screen.findByRole("button", { name: "Project: e-forms" });
    fireEvent.click(trigger);
    const again = await screen.findByRole("combobox", { name: "Search projects" });
    fireEvent.change(again, { target: { value: "agent" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(again, { key: "Escape" });
    await waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("false"));
    expect(screen.getByDisplayValue("Keep me")).toBe(message);
  });

  it("keeps the selected project when the system folder dialog is cancelled", async () => {
    const chooseProject = vi.fn().mockResolvedValueOnce((await sampleListFolders("C:\\code")).folder).mockResolvedValueOnce(null);
    render(<App api={api(SAMPLE_THREAD, { chooseProject })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Project: No project" }));
    fireEvent.click(await screen.findByRole("button", { name: "Choose folder" }));
    const trigger = await screen.findByRole("button", { name: "Project: code" });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("button", { name: "Choose folder" }));
    expect(chooseProject).toHaveBeenCalledTimes(2);
    expect(trigger.title).toBe("C:\\code");
  });

  it("reuses a chosen non-repository after remount without any thread history", async () => {
    const calls = api(SAMPLE_THREAD, { listThreads: async () => [] });
    const first = render(<App api={calls} />);
    fireEvent.click(await screen.findByRole("button", { name: "Project: No project" }));
    fireEvent.click(await screen.findByRole("button", { name: "Choose folder" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use you" }));
    first.unmount();

    for (const prompt of ["First", "Second"]) {
      const page = render(<App api={calls} />);
      fireEvent.click(await screen.findByRole("button", { name: "Project: No project" }));
      fireEvent.click(await screen.findByRole("option", { name: /you/ }));
      await screen.findByRole("button", { name: "Project: you" });
      fireEvent.change(screen.getByLabelText("Message"), { target: { value: prompt } });
      const start = screen.getByRole("button", { name: "Start thread" });
      await waitFor(() => expect(start.hasAttribute("disabled")).toBe(false));
      fireEvent.click(start);
      expect(calls.startThread).toHaveBeenLastCalledWith("claude", "C:\\Users\\you", prompt, expect.anything());
      page.unmount();
    }
  });

  it("previews pasted images and sends only the remaining image on the first turn", async () => {
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL(file: File) { return "blob:" + file.name; }
      static revokeObjectURL() {}
    });
    const calls = api();
    render(<App api={calls} />);
    const box = await screen.findByLabelText("Message");
    const files = ["one.png", "two.png"].map((name) => new File(["png"], name, { type: "image/png" }));
    fireEvent.paste(box, { clipboardData: { files } });
    expect((await screen.findByAltText("two.png")).getAttribute("src")).toBe("blob:two.png");
    fireEvent.click(screen.getByRole("button", { name: "Remove one.png" }));
    fireEvent.change(box, { target: { value: "Compare" } });
    fireEvent.click(screen.getByRole("button", { name: "Start thread" }));
    expect(calls.startThread).toHaveBeenCalledWith("claude", null, "Compare", expect.anything(), [
      { path: "C:\\media\\two.png", kind: "image", bytes: 3 },
    ]);
  });

  it("offers only fit providers and says why the others cannot be main agent", async () => {
    const calls = api();
    render(<App api={calls} />);

    fireEvent.click(await screen.findByRole("button", { name: "Project: No project" }));
    const recent = await screen.findByRole("option", { name: /e-forms/ });
    recent.focus();
    fireEvent.click(recent);
    const selected = await screen.findByRole("button", { name: "Project: e-forms" });
    expect(within(selected).getByText("git · main")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText("Message"));
    expect(selected.getAttribute("aria-expanded")).toBe("false");

    // Spec 63: the providers sit side by side; one that is not installed is left out.
    const group = screen.getByRole("radiogroup", { name: "Main agent" });
    expect(within(group).queryByRole("radio", { name: "Gemini" })).toBeNull();
    expect(within(group).getByRole("radio", { name: "Claude" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(group).getByRole("radio", { name: "Codex" }));

    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Why is the form slow?" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Start thread" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Start thread" }));
    expect(calls.startThread).toHaveBeenCalledWith("codex", "C:\\code\\e-forms", "Why is the form slow?", {
      model: null,
      thoughtLevel: null,
      trust: "standard",
    });
  });

  it("keeps an explicit main agent selection visible but refuses it outside the project's allowlist", async () => {
    const calls = api(SAMPLE_THREAD, {
      mainAgents: async (folder) => folder
        ? SAMPLE_CHOICES.map((choice) => choice.provider === "codex" ? { ...choice, available: false, reason: "Project policy excludes codex" } : choice)
        : SAMPLE_CHOICES,
    });
    render(<App api={calls} />);
    fireEvent.click(await screen.findByRole("radio", { name: "Codex" }));
    fireEvent.click(await screen.findByRole("button", { name: "Project: No project" }));
    fireEvent.click(await screen.findByRole("option", { name: /e-forms/ }));
    await screen.findByRole("button", { name: "Project: e-forms" });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Inspect this" } });
    expect(await screen.findByText(/Project policy excludes codex/)).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText("Message"), { key: "Enter" });
    expect(calls.startThread).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: "Claude" }));
    expect(screen.getByRole("button", { name: "Start thread" }).hasAttribute("disabled")).toBe(false);
  });

  it("says why an installed provider cannot lead a thread when it is picked", async () => {
    const codex = { ...SAMPLE_CHOICES[1]!, available: false, reason: "the probe found no mode in which Harness sees its writes before they happen" };
    const calls = api(SAMPLE_THREAD, { mainAgents: async () => [SAMPLE_CHOICES[0]!, codex, SAMPLE_CHOICES[2]!] });
    render(<App api={calls} />);

    const group = await screen.findByRole("radiogroup", { name: "Main agent" });
    fireEvent.click(within(group).getByRole("radio", { name: "Codex" }));
    expect(screen.getByText(/Codex cannot lead a thread yet: the probe found no mode/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hi" } });
    expect((screen.getByRole("button", { name: "Start thread" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("starts with the model and trust level picked, and Enter starts it", async () => {
    const calls = api(SAMPLE_THREAD, { defaultTrust: async () => "full" });
    render(<App api={calls} />);

    expect((await screen.findByRole("button", { name: "Trust" })).textContent).toBe("Full");
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    expect((await screen.findByRole("menuitemradio", { name: "Provider default (Opus 5.5)" })).getAttribute("aria-checked")).toBe("true");
    // Only the models kept on the Providers page are offered.
    expect(screen.queryByRole("menuitemradio", { name: "Haiku 5.5" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Sonnet 5.5" }));
    // Reasoning is the provider's, set on the Providers page, so there is no level to pick here.
    expect(screen.queryByRole("menuitemradio", { name: "High" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Trust" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /Ask me/ }));
    const box = screen.getByLabelText("Message");
    fireEvent.change(box, { target: { value: "Fix the postcode" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(calls.startThread).toHaveBeenCalledWith("claude", null, "Fix the postcode", {
      model: "sonnet",
      thoughtLevel: null,
      trust: "ask",
    });
  });

  it("browses to a repository without typing a path", async () => {
    const calls = api(SAMPLE_THREAD, { listThreads: async () => [] });
    render(<App api={calls} />);

    expect(await screen.findByText("No project")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Project: No project" }));
    fireEvent.click(await screen.findByRole("button", { name: "Choose folder" }));
    const browser = await screen.findByRole("region", { name: "Browse folders" });
    expect(document.activeElement).toBe(within(browser).getByLabelText("Folder path"));
    fireEvent.click(await within(browser).findByRole("button", { name: "C:\\" }));
    fireEvent.click(await within(browser).findByRole("button", { name: "code" }));
    fireEvent.change(within(browser).getByLabelText("Filter folders"), { target: { value: "for" } });
    expect(within(browser).queryByText("agent-os")).toBeNull();
    fireEvent.click(await within(browser).findByRole("button", { name: "Use e-forms" }));

    expect(screen.queryByRole("region", { name: "Browse folders" })).toBeNull();
    expect(screen.getByTitle("C:\\code\\e-forms")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Why is the form slow?" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Start thread" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Start thread" }));
    expect(calls.startThread).toHaveBeenCalledWith("claude", "C:\\code\\e-forms", "Why is the form slow?", {
      model: null,
      thoughtLevel: null,
      trust: "standard",
    });
  });

  it("lists earlier threads in the sidebar", async () => {
    render(<App api={api()} />);
    const nav = screen.getByRole("navigation", { name: "Threads" });
    expect(await within(nav).findByText(SAMPLE_META.title)).toBeTruthy();
  });
});

describe("spec 76e: pictures back to the agent", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  });

  it("draws on a copy, keeps the draft and adds a single PNG and note without sending early", async () => {
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) { this.open = true; },
      close(this: HTMLDialogElement) { this.open = false; },
    });
    vi.stubGlobal("URL", class extends URL { static createObjectURL() { return "blob:marked"; } });
    vi.stubGlobal("Image", class { src = ""; async decode() {} });
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback, type) => callback(new Blob(["png"], { type })));
    const calls = api(SAMPLE_MEDIA_THREAD);
    render(<App api={calls} initial={thread} />);
    const box = await screen.findByLabelText("Message");
    fireEvent.change(box, { target: { value: "First thought" } });
    fireEvent.click(screen.getByRole("img", { name: "skisser-b-kontakt-dator.png" }));
    fireEvent.click(screen.getByRole("button", { name: "Annotate" }));
    const editor = within(screen.getByRole("dialog", { name: "Annotate picture" }));
    const image = editor.getByRole("img");
    Object.defineProperties(image, { naturalWidth: { value: 800 }, naturalHeight: { value: 600 } });
    fireEvent.load(image);
    const layer = editor.getByLabelText("Drawing layer");
    Object.assign(layer, { setPointerCapture: vi.fn(), getBoundingClientRect: () => new DOMRect(5, 10, 400, 300) });
    const drag = () => {
      fireEvent.pointerDown(layer, { button: 0, isPrimary: true, clientX: 45, clientY: 40 });
      fireEvent.pointerMove(layer, { isPrimary: true, clientX: 165, clientY: 170 });
      fireEvent.pointerUp(layer, { isPrimary: true, clientX: 165, clientY: 170 });
    };
    drag();
    expect(layer.querySelector("rect")?.getAttribute("width")).toBe("240");
    fireEvent.click(editor.getByText("Arrow"));
    drag();
    fireEvent.click(editor.getByText("Undo"));
    expect(layer.querySelector("path")).toBeNull();
    drag();
    fireEvent.click(editor.getByText("Text"));
    fireEvent.change(editor.getByLabelText("Label"), { target: { value: "Here <&>" } });
    drag();
    fireEvent.change(editor.getByLabelText("Note"), { target: { value: "Move this" } });
    fireEvent.click(editor.getByText("Send to composer"));
    const name = "skisser-b-kontakt-dator-marked.png";
    await screen.findByRole("img", { name });
    expect(drawImage).toHaveBeenCalledTimes(2);
    expect(drawImage.mock.calls[0]![0]).toBe(image);
    const drawing = decodeURIComponent(drawImage.mock.calls[1]![0].src);
    expect(drawing).toContain("<rect");
    expect(drawing).toContain("<path");
    expect(drawing).toContain("Here &lt;&amp;&gt;");
    expect(calls.saveAttachment).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name, type: "image/png" }));
    expect(calls.sendMessage).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "First thought\n\nMove this", [{ path: "C:\\media\\" + name, kind: "image", bytes: 3 }]);
  });
});

describe("spec 68: media in the thread", () => {
  it("shows a folder as thumbnails and +N, and opens the viewer that pages, reveals and closes", async () => {
    const calls = api(SAMPLE_MEDIA_THREAD);
    render(<App api={calls} initial={thread} />);
    const group = (await screen.findAllByText("· 32 images"))[0]!.closest("[data-kind=media]") as HTMLElement;
    const thumbs = within(group).getAllByRole("button").filter((button) => button.getAttribute("title")?.endsWith(".png"));
    expect(thumbs).toHaveLength(4);
    expect(within(group).getByRole("button", { name: "+28" })).toBeTruthy();

    fireEvent.click(thumbs[0]!);
    const viewer = screen.getByRole("dialog", { name: "Image viewer" });
    expect(within(viewer).getByText("1 / 32")).toBeTruthy();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(within(viewer).getByText("2 / 32")).toBeTruthy();
    expect(within(viewer).getByText(SAMPLE_SHOTS[1]!.path)).toBeTruthy();
    fireEvent.click(within(viewer).getByRole("button", { name: /Show in folder/ }));
    expect(calls.revealMedia).toHaveBeenCalledWith(SAMPLE_SHOTS[1]!.path);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Image viewer" })).toBeNull();
  });

  it("shows one image on its own, files as rows that open, and the turn's diffs folded", async () => {
    const calls = api(SAMPLE_MEDIA_THREAD);
    render(<App api={calls} initial={thread} />);
    const single = await screen.findByRole("img", { name: "skisser-b-kontakt-dator.png" });
    expect(single.getAttribute("src")).toBe(`media://${SAMPLE_SHOTS[4]!.path}`);
    expect(single.closest("[data-kind=media]")?.textContent).not.toContain("+");

    fireEvent.click(screen.getByRole("button", { name: /resume\.md/ }));
    const preview = screen.getByRole("dialog", { name: "resume.md" });
    expect(calls.openMedia).not.toHaveBeenCalled();
    fireEvent.click(within(preview).getByRole("button", { name: "Close" }));

    const diff = screen.getAllByText("src/steps/AddressStep.tsx")[0]!.closest("details") as HTMLDetailsElement;
    expect(diff.textContent).toContain("+2");
    expect(diff.textContent).toContain("−2");
    expect(diff.querySelector("[data-kind=code]")?.textContent).toContain('+    <Stepper steps={steps} current="address" />');
  });

  it("shows Lucas's attachment above his bubble", async () => {
    render(<App api={api(SAMPLE_MEDIA_THREAD)} initial={thread} />);
    const bubble = await screen.findByText("Kan rubriken ligga så här i stället, ovanför stegen?");
    expect(within(bubble.parentElement!).getByRole("img", { name: "skisser-c-kontakt-mobil.png" })).toBeTruthy();
  });

  it("attaches a pasted or picked file and sends it with the message, or alone", async () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:preview", revokeObjectURL: () => undefined }));
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false });
    render(<App api={calls} initial={thread} />);
    const box = await screen.findByLabelText("Message");
    const shot = new File(["png"], "shot.png", { type: "image/png" });
    fireEvent.paste(box, { clipboardData: { files: [shot] } });
    const attached = await screen.findByRole("img", { name: "shot.png" });
    expect(attached.getAttribute("src")).toBe("blob:preview");
    expect(calls.saveAttachment).toHaveBeenCalledWith(shot);

    fireEvent.change(box, { target: { value: "Like this" } });
    fireEvent.keyDown(box, { key: "Enter" });
    const saved = { path: "C:\\media\\shot.png", kind: "image", bytes: 3 };
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "Like this", [saved]);
    expect(screen.queryByRole("img", { name: "shot.png" })).toBeNull();

    const notes = new File(["notes"], "notes.png", { type: "image/png" });
    fireEvent.change(screen.getByTestId("attach-input"), { target: { files: [notes] } });
    await screen.findByRole("img", { name: "notes.png" });
    fireEvent.click(screen.getByRole("button", { name: "Remove notes.png" }));
    expect(screen.queryByRole("img", { name: "notes.png" })).toBeNull();
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByTestId("attach-input"), { target: { files: [notes] } });
    await screen.findByRole("img", { name: "notes.png" });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(calls.sendMessage).toHaveBeenLastCalledWith(SAMPLE_META.id, "", [{ path: "C:\\media\\notes.png", kind: "image", bytes: 5 }]);
    vi.unstubAllGlobals();
  });

  it("says why a file could not be attached", async () => {
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false }, { saveAttachment: vi.fn(async () => Promise.reject(new Error("big.png is 30 MB; files up to 20 MB can be attached (media.attachmentMaxMb)"))) });
    render(<App api={calls} initial={thread} />);
    fireEvent.change(await screen.findByTestId("attach-input"), { target: { files: [new File(["x"], "big.png")] } });
    expect(await screen.findByText(/files up to 20 MB/)).toBeTruthy();
  });

  it("spec 69: a question lists its options one per row, takes a typed answer, and closes", async () => {
    const calls = api({ ...SAMPLE_THREAD, items: [{ type: "card", id: "card-2", question: "Which form?", options: ["Address", "Contact"], answer: null, dismissed: false, at: "2026-12-10T14:02:00.000Z", recommended: null, steps: [], auto: false }] });
    render(<App api={calls} initial={thread} />);
    const card = await screen.findByRole("group", { name: "Question for you" });
    fireEvent.change(within(card).getByLabelText("Your answer"), { target: { value: "Both" } });
    fireEvent.click(within(card).getByRole("button", { name: "Answer" }));
    expect(calls.answerCard).toHaveBeenCalledWith(SAMPLE_META.id, "card-2", "Both");
    fireEvent.click(within(card).getByRole("button", { name: "Contact" }));
    expect(calls.answerCard).toHaveBeenCalledWith(SAMPLE_META.id, "card-2", "Contact");
    fireEvent.click(within(card).getByRole("button", { name: "Close question" }));
    expect(calls.dismissCard).toHaveBeenCalledWith(SAMPLE_META.id, "card-2");
    cleanup();

    render(<App api={api({ ...SAMPLE_THREAD, items: [{ type: "card", id: "card-2", question: "Which form?", options: [], answer: "x", dismissed: true, at: "2026-12-10T14:02:00.000Z", recommended: null, steps: [], auto: false }] })} initial={thread} />);
    expect(await screen.findByText("Closed without an answer")).toBeTruthy();
  });

  it("a plan waits for an explicit decision and can be deferred, rejected, approved or revised", async () => {
    const plan: ThreadItem = {
      type: "card",
      id: "card-p",
      question: "Fix the postcode",
      options: ["Run it"],
      answer: null,
      dismissed: false,
      at: new Date(Date.now() - 4 * 60_000).toISOString(),
      recommended: "Run it",
      steps: ["Builder: move the check", "Reviewer: review it"],
      auto: false,
    };
    const calls = api({ ...SAMPLE_THREAD, items: [plan] });
    render(<App api={calls} initial={thread} />);
    const card = await screen.findByRole("group", { name: "Plan for you" });
    expect(within(card).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["1.Builder: move the check", "2.Reviewer: review it"]);
    expect(within(card).queryByLabelText("Answers itself")).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Decide later" }));
    expect(calls.answerCard).not.toHaveBeenCalled();
    expect(calls.dismissCard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Deferred/ }));
    const reopened = screen.getByRole("group", { name: "Plan for you" });
    fireEvent.click(within(reopened).getByRole("button", { name: "Reject plan" }));
    expect(calls.answerCard).toHaveBeenCalledWith(SAMPLE_META.id, "card-p", "Reject plan");
    fireEvent.click(within(reopened).getByRole("button", { name: "Run it" }));
    expect(calls.answerCard).toHaveBeenCalledWith(SAMPLE_META.id, "card-p", "Run it");
    fireEvent.change(within(reopened).getByLabelText("Your answer"), { target: { value: "Skip the reviewer" } });
    fireEvent.click(within(reopened).getByRole("button", { name: "Change" }));
    expect(calls.answerCard).toHaveBeenCalledWith(SAMPLE_META.id, "card-p", "Skip the reviewer");
    cleanup();

    render(<App api={api({ ...SAMPLE_THREAD, items: [{ ...plan, answer: "Run it", auto: true }] })} initial={thread} />);
    const answered = await screen.findByRole("group", { name: "Answered plan" });
    expect(answered.textContent).toContain("Answered for you with the recommendation: Run it");
    cleanup();

    render(<App api={api({ ...SAMPLE_THREAD, items: [{ ...plan, steps: [], options: ["A", "B"], recommended: "B" }] })} initial={thread} />);
    const question = await screen.findByRole("group", { name: "Question for you" });
    expect(within(question).getByRole("button", { name: /B/ }).textContent).toContain("Recommended");
    expect(within(question).queryByLabelText("Answers itself")).toBeNull();
  });

  it("hides both retry controls when the restored worker has no live task", async () => {
    const calls = api({ ...SAMPLE_THREAD,
      workers: SAMPLE_THREAD.workers.filter(worker => worker.id === "w1").map(worker => ({ ...worker, state: "failed", canRestart: false })),
      graph: [{ task: { id: "build", text: "Save postal codes as text", dependsOn: [], status: null }, status: "failed", owner: "w1", waiting: [], retry: false }],
    });
    render(<App api={calls} initial={thread} />);
    const graph = within(await screen.findByRole("region", { name: "Execution graph" }));
    expect(graph.queryByRole("button", { name: "Retry build" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show builder w1 on codex" }));
    expect(screen.getByRole("button", { name: /Show the change/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Run w1 again" })).toBeNull();
  });

  it("shows blocked dependencies and retries only the failed worker", async () => {
    const calls = api({ ...SAMPLE_THREAD, graph: [
        { task: { id: "build", text: "Save postal codes as text", dependsOn: [], status: null }, status: "failed", owner: "w1", waiting: [], retry: true },
        { task: { id: "docs", text: "Document the format", dependsOn: [], status: "completed" }, status: "completed", owner: null, waiting: [], retry: false },
        { task: { id: "test", text: "Check saved addresses", dependsOn: ["build", "docs"], status: null }, status: "blocked", owner: null, waiting: ["build"], retry: false },
      ] });
    render(<App api={calls} initial={thread} />);
    const graph = within(await screen.findByRole("region", { name: "Execution graph" }));
    expect(graph.getByText(/Waiting for build/)).toBeTruthy();
    expect(graph.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(graph.getByRole("button", { name: "Retry build" }));
    expect(calls.restartWorker).toHaveBeenCalledExactlyOnceWith(SAMPLE_META.id, "w1", null);
  });

  it("warns before retrying a message without its original attachments", async () => {
    const calls = api({
      ...SAMPLE_THREAD,
      turnRunning: false,
      items: [
        { type: "user", text: "Check this view", attachments: SAMPLE_SHOTS, at: SAMPLE_META.createdAt, steered: false },
        { type: "error", message: "Session closed" },
      ],
    });
    render(<App api={calls} initial={thread} />);
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByText("Only the text will be sent again.")).toBeTruthy();
    expect(calls.sendMessage).not.toHaveBeenCalled();
    fireEvent.click(retry);
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "Check this view", []);
  });

  it("warns about repeated failures without stopping work until the user intervenes", async () => {
    const calls = api({ ...SAMPLE_THREAD, repeatedFailure: { title: "Check forms", count: 3, worker: "w2" } });
    render(<App api={calls} initial={thread} />);
    const line = await screen.findByRole("status", { name: "Repeated failures" });
    expect(line.textContent).toContain("Check forms failed 3 times");
    expect(calls.stopWorker).not.toHaveBeenCalled();
    fireEvent.click(within(line).getByRole("button", { name: "Stop worker" }));
    expect(calls.stopWorker).toHaveBeenCalledWith(SAMPLE_META.id, "w2");
    expect(calls.stopTurn).not.toHaveBeenCalled();
  });

  it("spec 71: Continue after Harness closed mid-turn, Nudge or Stop a thread that seems stuck", async () => {
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false, interrupted: true });
    render(<App api={calls} initial={thread} />);
    const interrupted = await screen.findByRole("status", { name: "Interrupted" });
    fireEvent.click(within(interrupted).getByRole("button", { name: "Continue" }));
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, expect.stringContaining("Continue where you stopped"), []);
    cleanup();

    const stuck = api({ ...SAMPLE_THREAD, stalled: true, lastActivityAt: new Date(Date.now() - 12 * 60_000).toISOString() });
    render(<App api={stuck} initial={thread} />);
    const line = await screen.findByRole("status", { name: "Seems stuck" });
    expect(line.textContent).toContain("Nothing new for 12 min");
    fireEvent.click(within(line).getByRole("button", { name: "Nudge" }));
    expect(stuck.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, expect.stringContaining("If you are stuck"), []);
    expect(stuck.steerTurn).toHaveBeenCalledWith(SAMPLE_THREAD.meta.id);
    fireEvent.click(within(line).getByRole("button", { name: "Stop" }));
    expect(stuck.stopWorker).toHaveBeenCalledWith(SAMPLE_META.id, "w2");
    expect(stuck.stopTurn).toHaveBeenCalledWith(SAMPLE_THREAD.meta.id);
  });

  it("spec 71: the context ring opens its numbers and Compact once no turn runs", async () => {
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false, workers: [] });
    render(<App api={calls} initial={thread} />);
    fireEvent.click(await screen.findByRole("button", { name: "Context 42% full" }));
    expect(await screen.findByText(/84k of 200k tokens/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Compact" }));
    expect(calls.compactThread).toHaveBeenCalledWith(SAMPLE_META.id);
  });

  it("offers only approved alternatives when the previous model is excluded", async () => {
    const calls = api({
      ...SAMPLE_THREAD,
      workers: SAMPLE_THREAD.workers.map(worker => ({
        ...worker, canRestart: false, restartModels: [{ id: "sonnet", name: "Sonnet 5.5" }],
      })),
    });
    render(<App api={calls} initial={thread} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show reviewer w2 on claude" }));
    fireEvent.click(screen.getByRole("button", { name: "Run w2 again" }));
    const menu = within(await screen.findByRole("menu"));
    expect(menu.queryByRole("menuitem", { name: /Opus|Same model/ })).toBeNull();
    fireEvent.click(menu.getByRole("menuitem", { name: "Sonnet 5.5" }));
    expect(calls.restartWorker).toHaveBeenCalledWith(SAMPLE_META.id, "w2", "sonnet");
  });

  it("offers the new provider’s models when a failed worker runs again", async () => {
    const calls = api({
      ...SAMPLE_THREAD,
      workers: SAMPLE_THREAD.workers.map(worker => worker.id === "w2"
        ? {
            ...worker, state: "failed" as const, model: "standard", restartProvider: "codex",
            restartModels: [{ id: "standard", name: "codex Standard" }, { id: "gpt-5.5-codex", name: "gpt-5.5-codex" }],
          }
        : worker),
    }, {
      mainAgents: async () => SAMPLE_CHOICES.map(choice => ({
        ...choice,
        models: [...choice.models, { id: "standard", name: choice.provider + " Standard" }],
      })),
    });
    render(<App api={calls} initial={thread} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show reviewer w2 on claude" }));
    expect(screen.getByText("claude Standard")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Run w2 again" }));
    const menu = within(await screen.findByRole("menu"));
    expect(menu.getByRole("menuitem", { name: "Run on Codex" })).toBeTruthy();
    expect(menu.getByRole("menuitem", { name: "codex Standard" })).toBeTruthy();
    expect(menu.queryByRole("menuitem", { name: /Opus|Sonnet|Same model/ })).toBeNull();
    expect(menu.queryByRole("menuitem", { name: "gpt-5.5" })).toBeNull();
    fireEvent.click(menu.getByRole("menuitem", { name: "gpt-5.5-codex" }));
    expect(calls.restartWorker).toHaveBeenCalledWith(SAMPLE_META.id, "w2", "gpt-5.5-codex");
  });

  it("spec 71: Lucas writes to a running worker and runs a task again on another model", async () => {
    const calls = api();
    render(<App api={calls} initial={thread} />);
    await screen.findByRole("region", { name: "Workers" });
    fireEvent.click(screen.getByRole("button", { name: "Show reviewer w2 on claude" }));
    fireEvent.click(screen.getByRole("button", { name: "Message reviewer w2 on claude" }));
    fireEvent.change(screen.getByLabelText("Message to w2"), { target: { value: "Look at the tests too" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the worker" }));
    expect(calls.messageWorker).toHaveBeenCalledWith(SAMPLE_META.id, "w2", "Look at the tests too");
    fireEvent.click(screen.getByRole("button", { name: "Run w2 again" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Same model" }));
    expect(calls.restartWorker).toHaveBeenCalledWith(SAMPLE_META.id, "w2", null);
  });

  it("spec 69: shows the words on their way and what the turn is doing", async () => {
    render(<App api={api({ ...SAMPLE_THREAD, live: { thought: false, text: "The postcode is dropped in **serialize**" } })} initial={thread} />);
    expect(await screen.findByText("serialize")).toBeTruthy();
    const working = screen.getByLabelText("Working");
    expect(working.textContent).toContain("Working");
    cleanup();

    render(<App api={api()} initial={thread} />);
    expect((await screen.findByLabelText("Working")).textContent).toContain("pnpm vitest run src/forms");
  });

  it("spec 69: a waiting message can go now, be taken back, and Up brings back the last message", async () => {
    const calls = api({ ...SAMPLE_THREAD, queued: ["Also check the tests"] });
    render(<App api={calls} initial={thread} />);
    const waiting = await screen.findByLabelText("Waiting message");
    fireEvent.click(within(waiting).getByRole("button", { name: "Send now" }));
    expect(calls.steerTurn).toHaveBeenCalledWith(SAMPLE_THREAD.meta.id);
    fireEvent.click(within(waiting).getByRole("button", { name: "Edit" }));
    expect(calls.unqueueMessage).toHaveBeenCalledWith(SAMPLE_META.id, 0);
    const box = screen.getByLabelText("Message") as HTMLTextAreaElement;
    await screen.findByDisplayValue("Also check the tests");
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.keyDown(box, { key: "ArrowUp" });
    expect(box.value).toBe("Why does the address form lose the postcode?");
  });

  it("number shortcuts are local to the question, Escape defers without answering", async () => {
    const calls = api({ ...SAMPLE_THREAD, items: [{ type: "card", id: "card-3", question: "Which form?", options: ["Address", "Contact"], answer: null, dismissed: false, at: "2026-12-10T14:02:00.000Z", recommended: null, steps: [], auto: false }] });
    render(<App api={calls} initial={thread} />);
    const card = await screen.findByRole("group", { name: "Question for you" });
    fireEvent.keyDown(document.body, { key: "2" });
    fireEvent.keyDown(screen.getByLabelText("Message"), { key: "1" });
    fireEvent.keyDown(within(card).getByLabelText("Your answer"), { key: "1" });
    expect(calls.answerCard).not.toHaveBeenCalled();
    const option = within(card).getByRole("button", { name: "Address" });
    fireEvent.keyDown(option, { key: "2" });
    expect(calls.answerCard).toHaveBeenCalledWith(SAMPLE_META.id, "card-3", "Contact");
    fireEvent.keyDown(option, { key: "Escape" });
    expect(calls.dismissCard).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Deferred/ })).toBeTruthy();
  });

  it("does not grant command permission by number or free text", async () => {
    const calls = api({ ...SAMPLE_THREAD, items: [{ type: "card", id: "card-action", question: "Run this command?", options: ["Allow", "Refuse"], answer: null, dismissed: false, at: "2026-12-10T14:02:00.000Z", recommended: null, steps: [], auto: false }] });
    render(<App api={calls} initial={thread} />);
    const card = await screen.findByRole("group", { name: "Question for you" });
    const button = within(card).getByRole("button", { name: "Allow" });
    fireEvent.keyDown(button, { key: "1" });
    expect(calls.answerCard).not.toHaveBeenCalled();
    expect(within(card).queryByLabelText("Your answer")).toBeNull();
    fireEvent.click(button);
    expect(calls.answerCard).toHaveBeenCalledWith(SAMPLE_META.id, "card-action", "Allow");
  });

  it("spec 70: / offers the playbooks, Enter completes one", async () => {
    render(<App api={api({ ...SAMPLE_THREAD, turnRunning: false })} initial={thread} />);
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "/inv" } });
    const list = screen.getByRole("listbox", { name: "Playbooks" });
    expect(within(list).getAllByRole("option").map((option) => option.textContent)).toEqual(["/investigationInvestigation"]);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box.value).toBe("/investigation ");
  });

  it("spec 70: an earlier message can be changed and sent again, and a turn shows its time", async () => {
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false });
    render(<App api={calls} initial={thread} />);
    expect((await screen.findAllByText(/· 2:14 · 42.1k in \/ 1.8k out/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Edit and send again" })[0] as HTMLElement);
    const box = screen.getByLabelText("Message") as HTMLTextAreaElement;
    expect(box.value).toBe("Why does the address form lose the postcode?");
    fireEvent.change(box, { target: { value: "Why does it lose the city?" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, expect.stringContaining("I mean:\n\nWhy does it lose the city?"), []);
  });

  it("spec 70: a long paste goes as a text file, and the thread can run again", async () => {
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false, pasteAsFileLines: 3 });
    render(<App api={calls} initial={thread} />);
    const box = await screen.findByLabelText("Message");
    fireEvent.paste(box, { clipboardData: { files: [], getData: () => "a\nb\nc\nd" } });
    expect(calls.saveAttachment).toHaveBeenCalledWith(expect.objectContaining({ name: "pasted.txt" }));
    fireEvent.click(screen.getByRole("button", { name: "Run again in a new thread" }));
    expect(calls.rerunThread).toHaveBeenCalledWith(SAMPLE_META.id);
  });

  it("spec 70: the work card shows what a running worker is doing", async () => {
    render(<App api={api()} initial={thread} />);
    const card = await screen.findByRole("region", { name: "Workers" });
    expect(within(card).getByLabelText("Doing now").textContent).toBe("Read src/forms/serialize.test.ts");
  });

  it("spec 73: Enter goes into the running turn, Ctrl+Enter waits, and a message sent there shows it", async () => {
    const calls = api({
      ...SAMPLE_THREAD,
      items: [...SAMPLE_THREAD.items, { type: "user", at: "2026-12-10T14:03:00.000Z", text: "Also the footer", attachments: [], steered: true }],
    });
    render(<App api={calls} initial={thread} />);
    expect(await screen.findByText("Enter adds to this turn · Ctrl+Enter after it")).toBeTruthy();
    expect(screen.getByText("Added during the turn")).toBeTruthy();
    const box = screen.getByLabelText("Message");
    fireEvent.change(box, { target: { value: "Check the tests too" } });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "Check the tests too", [], true);
    cleanup();

    render(<App api={api({ ...SAMPLE_THREAD, followUp: "queue" })} initial={thread} />);
    expect(await screen.findByText("Enter sends after this turn · Ctrl+Enter adds to it")).toBeTruthy();
    cleanup();

    render(<App api={api({ ...SAMPLE_THREAD, turnRunning: false, items: [...SAMPLE_THREAD.items, { type: "compacted", provider: "claude", auto: true }] })} initial={thread} />);
    expect(await screen.findByText(/Context was full · Claude goes on in a fresh session/)).toBeTruthy();
  });

  it("spec 73: a model of another provider hands the thread over with that model", async () => {
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false });
    render(<App api={calls} initial={thread} />);
    fireEvent.click(await screen.findByRole("button", { name: "Model" }));
    const codex = await screen.findByRole("group", { name: "Codex" });
    fireEvent.click(within(codex).getByRole("menuitemradio", { name: "gpt-5.5" }));
    expect(calls.switchMainAgent).toHaveBeenCalledWith(SAMPLE_META.id, "codex", "gpt-5.5");
    cleanup();

    // While a turn runs, the other providers wait for it.
    render(<App api={api()} initial={thread} />);
    fireEvent.click(await screen.findByRole("button", { name: "Model" }));
    const waiting = await screen.findByRole("group", { name: "Codex" });
    expect(within(waiting).getByRole("menuitemradio", { name: "gpt-5.5" }).getAttribute("aria-disabled")).toBe("true");
  });
});
