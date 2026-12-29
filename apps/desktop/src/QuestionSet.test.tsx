import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Api } from "./api";
import { App } from "./App";
import { Decision } from "./components/decision-inbox";
import type { ThreadItem } from "./contracts/ThreadItem";
import { thread } from "./fixtures/openThread";
import { SAMPLE_SET } from "./fixtures/sample-questions";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";
import { joinAnswers, splitAnswers } from "./lib/questionSet";

let count = 0;
let id = "";
beforeEach(() => { id = `set-${count++}`; });
const item = (answer: string | null = null): ThreadItem => ({ type: "card", id, question: "4 questions, first: Where?", options: [], recommended: null, set: SAMPLE_SET, answer, dismissed: false, auto: false, at: SAMPLE_META.createdAt, steps: [] });
const open = async (extra: Partial<Api> = {}) => {
  const calls = api({ ...SAMPLE_THREAD, items: [item()] }, extra);
  render(<App api={calls} initial={thread} />);
  return { calls, card: within(await screen.findByRole("group", { name: "Questions for you" })) };
};
const joined = (...answers: string[]) => joinAnswers(SAMPLE_SET, answers);

describe("several questions on one card", () => {
  it("goes to the next question with each answer and sends them all with the last", async () => {
    const { calls, card } = await open();
    expect(card.getByText("1 of 4")).toBeTruthy();
    expect(card.queryByRole("button", { name: "Back" })).toBeNull();
    fireEvent.click(card.getByRole("button", { name: /On the account page/ }));
    expect(card.getByText("2 of 4")).toBeTruthy();
    const field = card.getByRole("textbox", { name: "Your answer" });
    expect(card.getByRole("button", { name: "Next" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(field, { target: { value: "Twenty" } });
    fireEvent.click(card.getByRole("button", { name: "Next" }));
    fireEvent.click(card.getByRole("button", { name: /The order keeps/ }));
    expect(card.getByRole("button", { name: "Send" })).toBeTruthy();
    expect(calls.answerCard).not.toHaveBeenCalled();
    fireEvent.click(card.getByRole("button", { name: /Never/ }));
    expect(calls.answerCard).toHaveBeenCalledExactlyOnceWith(SAMPLE_META.id, id, joined("On the account page", "Twenty", "The order keeps the address", "Never"));
  });

  it("goes back to change an answer, and to a question that was passed over", async () => {
    const { calls, card } = await open();
    fireEvent.click(card.getByRole("button", { name: /At checkout/ }));
    fireEvent.click(card.getByRole("button", { name: "Back" }));
    expect(card.getByRole("button", { name: /At checkout/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(card.getByRole("button", { name: /In both places/ }));
    fireEvent.click(card.getByRole("button", { name: "Question 4" }));
    fireEvent.click(card.getByRole("button", { name: /Never/ }));
    expect(card.getByText("2 of 4")).toBeTruthy();
    fireEvent.click(card.getByRole("button", { name: /Only one/ }));
    fireEvent.click(card.getByRole("button", { name: /The order keeps/ }));
    expect(card.getByText("4 of 4")).toBeTruthy();
    fireEvent.click(card.getByRole("button", { name: "Send" }));
    expect(calls.answerCard).toHaveBeenCalledExactlyOnceWith(SAMPLE_META.id, id, joined("In both places", "Only one", "The order keeps the address", "Never"));
  });

  it("leaves the rest to the agent and keeps what was answered", async () => {
    const { calls, card } = await open();
    expect(card.getByRole("button", { name: "Let the agent choose all" })).toBeTruthy();
    fireEvent.click(card.getByRole("button", { name: /In both places/ }));
    fireEvent.click(card.getByRole("button", { name: "Let the agent choose the rest" }));
    expect(calls.answerCard).toHaveBeenCalledExactlyOnceWith(SAMPLE_META.id, id,
      joined("In both places", "Up to ten (your recommendation)", "The order keeps the address (your recommendation)", "After the purchase (your recommendation)"));
  });

  it("keeps the answers when put off, and leaves the message field to the agent", async () => {
    const { calls, card } = await open();
    fireEvent.click(card.getByRole("button", { name: /At checkout/ }));
    fireEvent.click(card.getByRole("button", { name: "Answer later" }));
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Fix the logo meanwhile" } });
    fireEvent.keyDown(screen.getByLabelText("Message"), { key: "Enter" });
    expect(calls.answerCard).not.toHaveBeenCalled();
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "Fix the logo meanwhile", []);
    fireEvent.click(screen.getByRole("button", { name: /1 of 4 answered/ }));
    expect(screen.getByText("2 of 4")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Question 1, answered" })).toBeTruthy();
  });

  it("answers by number and leaves digits in the field alone", async () => {
    const { calls, card } = await open();
    fireEvent.keyDown(card.getByRole("button", { name: /At checkout/ }), { key: "2" });
    expect(card.getByText("2 of 4")).toBeTruthy();
    fireEvent.keyDown(card.getByRole("textbox", { name: "Your answer" }), { key: "1" });
    expect(card.getByText("2 of 4")).toBeTruthy();
    expect(calls.answerCard).not.toHaveBeenCalled();
  });

  it("shows each answer under its question", async () => {
    render(<App api={api({ ...SAMPLE_THREAD, items: [item(joined("A", "B\n\nmore", "C", "D"))] })} initial={thread} />);
    const answered = await screen.findByRole("group", { name: "Answered questions" });
    expect(answered.textContent).toContain("You answered 4 questions");
    expect(within(answered).getByText(/^B\s+more$/)).toBeTruthy();
    cleanup();
    render(<App api={api({ ...SAMPLE_THREAD, items: [item("Something else")] })} initial={thread} />);
    expect((await screen.findByRole("group", { name: "Answered question" })).textContent).toContain("You answered: Something else");
    expect(splitAnswers(SAMPLE_SET, "Something else")).toBeNull();
  });

  it("is the same card in a project, names who asks, and keeps the answers when sending fails", async () => {
    const onAnswer = vi.fn(async () => { throw new Error("No contact"); });
    const card = { id, question: "2 questions", options: [], recommended: null, reviewInThread: false, set: { from: "The reviewer (w2)", questions: SAMPLE_SET.questions.slice(0, 2) } };
    render(<Decision meta={SAMPLE_META} card={card} onOpen={vi.fn()} onAnswer={onAnswer} onLater={vi.fn()} />);
    expect(screen.getByText("The reviewer (w2)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /At checkout/ }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Only one/ })); });
    expect(onAnswer).toHaveBeenCalledOnce();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Only one/ }).getAttribute("aria-pressed")).toBe("true");
  });
});
