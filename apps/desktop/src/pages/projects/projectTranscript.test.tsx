import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { ThreadItem } from "@/contracts/ThreadItem";
import { SAMPLE_THREAD } from "@/fixtures/sample-thread";
import { RunningTurn } from "../LiveWords";
import { projectTranscript } from "./projectTranscript";

const marker = "[feedback-inline]";
const project = {
  ...SAMPLE_THREAD,
  meta: { ...SAMPLE_THREAD.meta, member: { project: "p1", chat: true } },
  items: [] as ThreadItem[], workers: [], turnRunning: true, turnStartedAt: null,
};
afterEach(cleanup);

it("keeps the running status through every prefix, then restores the full text if the agent explains the marker", () => {
  const turn = (text: string, chat = true) => <RunningTurn view={{
    ...project, meta: { ...project.meta, member: { project: "p1", chat } },
    live: { thought: false, text },
  }} />;
  const { rerender, container } = render(turn(""));
  for (let n = 1; n <= marker.length; n++) {
    rerender(turn("\n " + marker.slice(0, n)));
    expect(container.querySelector("[data-kind=live]")).toBeNull();
    expect(screen.getByLabelText("Working")).toBeTruthy();
  }
  rerender(turn(marker + " is an example."));
  expect(container.textContent).toContain(marker + " is an example.");
  rerender(turn(marker, false));
  expect(container.textContent).toContain(marker);
});

it("keeps attachments, cards, quoted text and the original ledger intact", () => {
  const media = [{ folder: "docs", files: [], total: 1 }];
  const agent = { type: "agent" as const, at: "1", text: marker, media: [], diffs: [] };
  const card: ThreadItem = { type: "card", at: "2", id: "ask", question: marker, steps: [], options: [],
    recommended: null, answer: null, auto: false, dismissed: false };
  const quote = { ...agent, text: "> " + marker };
  const partial = { ...agent, text: "[feedback" };
  const view = { ...project, items: [agent, { ...agent, media }, card, quote, partial] };
  expect(projectTranscript(view).items).toEqual([{ ...agent, text: "", media }, card, quote, partial]);
  expect(view.items).toHaveLength(5);
  expect(view.items[1]).toMatchObject({ text: marker });
  const other = { ...view, meta: { ...project.meta, member: { project: "p1", chat: false } } };
  expect(projectTranscript(other)).toBe(other);
});
