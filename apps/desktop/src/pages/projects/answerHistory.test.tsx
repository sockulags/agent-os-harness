import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ProjectAnswer } from "@/contracts/ProjectAnswer";
import type { ThreadItem } from "@/contracts/ThreadItem";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { openProject, showProject } from "@/fixtures/projectView";
import { SAMPLE_PROJECT_ROWS } from "@/fixtures/sample-projects";
import { SAMPLE_THREAD } from "@/fixtures/sample-thread";
import { NEWS_OPENING } from "./news";

afterEach(() => { cleanup(); localStorage.clear(); });

const [chat, member] = SAMPLE_PROJECT_ROWS as [ThreadRow, ThreadRow];
const at = (n: number) => `2026-12-25T09:0${n}:00.000Z`;
const user = (n: number, text: string): ThreadItem => ({ type: "user", text, at: at(n), attachments: [], steered: false });
const agent = (n: number, text: string): ThreadItem => ({ type: "agent", text, at: at(n), media: [], diffs: [] });
const news = (n: number, id: string) => user(n, `${NEWS_OPENING}\n\n- "${id}" (${id}) waits for the user's answer to: Question ${id}\n\nTell the user.`);
const card = (thread: string, n: number): ProjectAnswer => ({
  thread, id: "same", question: "Question " + thread, steps: [], answer: "Yes", askedAt: at(n), answeredAt: at(7),
});
const row = (thread: string, n: number, open: boolean): ThreadRow => ({
  ...member, meta: { ...member.meta, id: thread, title: thread },
  status: open ? "waiting" : "idle", questions: open ? 1 : 0,
  decisions: open ? [{ ...card(thread, n), options: ["Yes", "No"], recommended: null, reviewInThread: false }] : [],
});

it("joins identical card IDs to the right thread, restores both answers and leaves an open question alone", async () => {
  const saved = [card("t1", 1), card("t2", 3)];
  const rows = [chat, row("t1", 1, false), row("t2", 3, false), row("t3", 5, true)];
  const items = [news(1, "t1"), agent(2, "First request"), news(3, "t2"), agent(4, "Second request")];
  const answerCard = vi.fn(async () => undefined);
  const mount = () => showProject({
    answerCard, projectAnswers: async () => [saved[1]!, ...saved],
    threadView: async () => ({ ...SAMPLE_THREAD, meta: chat.meta, items }),
  }, undefined, rows);
  mount();
  await openProject();
  await waitFor(() => expect(screen.getAllByRole("group", { name: "Answered question" })).toHaveLength(2));
  cleanup();
  items.push(user(8, "A later message"), agent(9, "Latest reply"));
  mount();
  await openProject();
  await screen.findByText("Question t1");
  const order = ["First request", "Question t1", "Second request", "Question t2", "A later message", "Latest reply"];
  const nodes = order.map(text => screen.getByText(text));
  nodes.slice(1).forEach((node, i) => expect(nodes[i]!.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy());
  expect(screen.getAllByText("You answered: Yes")).toHaveLength(2);
  const open = screen.getByRole("region", { name: "Question from t3" });
  expect(within(open).getByRole("button", { name: "Yes" })).toBeTruthy();
  expect(answerCard).not.toHaveBeenCalled();
});

it("remembers an early answer without news by ID, keeping its text in the ledger", async () => {
  const items = [agent(1, "Here is the question"), user(4, "Newer message")];
  const saved: ProjectAnswer[] = [];
  const answerCard = vi.fn(async () => { saved.push(card("t1", 2)); });
  const mount = () => showProject({
    answerCard, projectAnswers: async () => [...saved],
    listThreads: async () => [chat, row("t1", 2, !saved.length)],
    threadView: async () => ({ ...SAMPLE_THREAD, meta: chat.meta, items }),
  });
  mount();
  await openProject();
  const open = await screen.findByRole("region", { name: "Question from t1" });
  fireEvent.click(within(open).getByRole("button", { name: "Yes" }));
  await screen.findByText("You answered: Yes");
  expect(answerCard).toHaveBeenCalledWith("t1", "same", "Yes");
  expect(localStorage.getItem("project-answer-positions:p1")).not.toContain("Question t1");
  cleanup();
  mount();
  await openProject();
  const answer = await screen.findByText("You answered: Yes");
  expect(answer.compareDocumentPosition(screen.getByText("Newer message")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(answerCard).toHaveBeenCalledTimes(1);
});
