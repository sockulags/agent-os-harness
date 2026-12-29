import { api } from "./fixtures/threadApi";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { Api } from "./api";
import { App } from "./App";
import type { ThreadItem } from "./contracts/ThreadItem";
import { thread } from "./fixtures/openThread";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";

describe("thread view", () => {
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
    fireEvent.click(worker.getByRole("button", { name: "Answer later" }));
    fireEvent.click(screen.getByRole("button", { name: "Hide reviewer w2 on claude" }));
    fireEvent.click(screen.getByRole("button", { name: "Show reviewer w2 on claude" }));
    fireEvent.click(screen.getByRole("button", { name: /For later.*Which test/ }));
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
    // A single question is answered in the message field; with two, each has its own.
    expect(within(group).queryByLabelText("Your answer")).toBeNull();
    calls.threadView = async () => ({ ...view, items: [{ ...card, id: "another-card", question: "Which test?" }, card] });
    await act(async () => changed.mock.calls.at(-1)?.[0](SAMPLE_META.id));
    const second = screen.getAllByRole("group", { name: "Question for you" })[1]!;
    fireEvent.change(within(second).getByLabelText("Your answer"), { target: { value: "#14" } });
    fireEvent.click(within(second).getByRole("button", { name: "Answer later" }));
    expect(calls.answerCard).not.toHaveBeenCalled();
    calls.threadView = async () => ({ ...view, turnRunning: false, items: [{ ...card, id: "another-card", question: "Which test?" }, card, reply, { type: "turnEnded", stopReason: "end_turn" }] });
    await act(async () => changed.mock.calls.at(-1)?.[0](SAMPLE_META.id));
    fireEvent.click(screen.getByRole("button", { name: /For later.*Which issue/ }));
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

  it("answers a waiting card and stops a running turn", async () => {
    const calls = api();
    render(<App api={calls} initial={thread} />);

    const card = await screen.findByRole("group", { name: "Question for you" });
    fireEvent.click(within(card).getByRole("button", { name: "Refuse" }));
    expect(calls.answerCard).toHaveBeenCalledWith(SAMPLE_META.id, "card-1", "Refuse");

    expect(screen.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Stop" }));
    expect(calls.stopTurn).toHaveBeenCalledWith(SAMPLE_THREAD.meta.id);
  });
});

describe("answering thread questions", () => {
  it("spec 69: a question lists its options one per row, takes a typed answer, and closes", async () => {
    const calls = api({ ...SAMPLE_THREAD, items: [{ type: "card", id: "card-2", question: "Which form?", options: ["Address", "Contact"], answer: null, dismissed: false, at: "2026-12-10T14:02:00.000Z", recommended: null, steps: [], auto: false }] });
    render(<App api={calls} initial={thread} />);
    const card = await screen.findByRole("group", { name: "Question for you" });
    const field = screen.getByLabelText("Message");
    fireEvent.change(field, { target: { value: "Both" } });
    expect(screen.getByText("Answers the question")).toBeTruthy();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(calls.answerCard).toHaveBeenCalledWith(SAMPLE_META.id, "card-2", "Both");
    expect(calls.sendMessage).not.toHaveBeenCalled();
    fireEvent.click(within(card).getByRole("button", { name: "Contact" }));
    expect(calls.answerCard).toHaveBeenCalledWith(SAMPLE_META.id, "card-2", "Contact");
    fireEvent.click(within(card).getByRole("button", { name: "Go on without" }));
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
    fireEvent.click(screen.getByRole("button", { name: /For later/ }));
    const reopened = screen.getByRole("group", { name: "Plan for you" });
    fireEvent.click(within(reopened).getByRole("button", { name: "Reject and stop" }));
    expect(calls.answerCard).toHaveBeenCalledWith(SAMPLE_META.id, "card-p", "Reject plan");
    fireEvent.click(within(reopened).getByRole("button", { name: "Approve and start" }));
    expect(calls.answerCard).toHaveBeenCalledWith(SAMPLE_META.id, "card-p", "Run it");
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Skip the reviewer" } });
    expect(screen.getByText("Changes the plan")).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText("Message"), { key: "Enter" });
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

  it("sends what is in the field to the agent instead when the user says so", async () => {
    const calls = api({ ...SAMPLE_THREAD, items: [{ type: "card", id: "card-2", question: "Which form?", options: ["Address"], answer: null, dismissed: false, at: "2026-12-10T14:02:00.000Z", recommended: null, steps: [], auto: false }] });
    render(<App api={calls} initial={thread} />);
    await screen.findByRole("group", { name: "Question for you" });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Look at the tests too" } });
    fireEvent.click(screen.getByRole("button", { name: "Send as a message instead" }));
    fireEvent.keyDown(screen.getByLabelText("Message"), { key: "Enter" });
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "Look at the tests too", []);
    expect(calls.answerCard).not.toHaveBeenCalled();
  });

  it("number shortcuts leave written text alone, Escape defers without answering", async () => {
    const calls = api({ ...SAMPLE_THREAD, items: [{ type: "card", id: "card-3", question: "Which form?", options: ["Address", "Contact"], answer: null, dismissed: false, at: "2026-12-10T14:02:00.000Z", recommended: null, steps: [], auto: false }] });
    render(<App api={calls} initial={thread} />);
    const card = await screen.findByRole("group", { name: "Question for you" });
    fireEvent.keyDown(screen.getByLabelText("Message"), { key: "1" });
    expect(calls.answerCard).not.toHaveBeenCalled();
    const option = within(card).getByRole("button", { name: "Address" });
    fireEvent.keyDown(option, { key: "2" });
    expect(calls.answerCard).toHaveBeenCalledWith(SAMPLE_META.id, "card-3", "Contact");
    fireEvent.keyDown(option, { key: "Escape" });
    expect(calls.dismissCard).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /For later/ })).toBeTruthy();
  });

  it("does not grant command permission by number or free text", async () => {
    const calls = api({ ...SAMPLE_THREAD, items: [{ type: "card", id: "card-action", question: "Run this command?", options: ["Allow", "Refuse"], answer: null, dismissed: false, at: "2026-12-10T14:02:00.000Z", recommended: null, steps: [], auto: false }] });
    render(<App api={calls} initial={thread} />);
    const card = await screen.findByRole("group", { name: "Question for you" });
    const button = within(card).getByRole("button", { name: "Allow" });
    fireEvent.keyDown(button, { key: "1" });
    expect(calls.answerCard).not.toHaveBeenCalled();
    expect(within(card).queryByLabelText("Your answer")).toBeNull();
    const composer = screen.getByLabelText("Message");
    fireEvent.change(composer, { target: { value: "Allow" } });
    fireEvent.keyDown(composer, { key: "Enter" });
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "Allow", []);
    expect(calls.answerCard).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(calls.answerCard).toHaveBeenCalledWith(SAMPLE_META.id, "card-action", "Allow");
  });
});
