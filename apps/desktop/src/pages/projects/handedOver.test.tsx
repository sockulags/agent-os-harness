import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { ProjectHandoff } from "@/contracts/ProjectHandoff";
import { SAMPLE_PROJECT, SAMPLE_PROJECT_ROWS } from "@/fixtures/sample-projects";
import { SAMPLE_THREAD } from "@/fixtures/preview-thread";
import { HandedOver } from "./HandedOver";
import { NewsItem } from "./NewsItem";
import { NEWS_OPENING, OpenThread } from "./news";

afterEach(cleanup);

const view = { ...SAMPLE_THREAD, meta: SAMPLE_PROJECT_ROWS[1]!.meta, items: [
  { type: "user" as const, text: "Go on. I also want dictation.", attachments: [], steered: false, at: "2026-12-25T10:00:00.000Z" },
] };
const handoff = (id: string, extra: Partial<ProjectHandoff> = {}): ProjectHandoff =>
  ({ id, from: view.meta.id, title: "Add dictation", at: "2026-12-25T10:01:00.000Z", to: null, ...extra });

it("shows where the work went, with the way there, until the user writes again", () => {
  const open = vi.fn();
  const shown = (handoffs: ProjectHandoff[]) =>
    <HandedOver project={{ ...SAMPLE_PROJECT, handoffs }} view={view} rows={SAMPLE_PROJECT_ROWS} onOpen={open} />;
  const page = render(shown([
    handoff("h1", { at: "2026-12-25T09:00:00.000Z", title: "From the message before" }),
    handoff("h2", { from: "p1-field", title: "From another thread" }),
    handoff("h3"),
  ]));
  expect(screen.getByRole("list", { name: "Handed over" }).textContent).toBe("“Add dictation” handed over to the project’s chat");
  page.rerender(shown([handoff("h3", { to: "p1-mail" })]));
  fireEvent.click(screen.getByRole("button", { name: "Open Show the discount in the receipt mail" }));
  expect(open).toHaveBeenCalledWith("p1-mail");
  page.rerender(shown([]));
  expect(screen.queryByRole("list")).toBeNull();
});

it("tells in the chat which thread hands over what", () => {
  const text = `${NEWS_OPENING} It grants no permissions.\n\n- "Split settings" (t20261225090100-aaaa) hands over h3: Add dictation\nThe user's own words in that thread, copied by Squad:\n> - "Dictation"\n>\n> please\nWhat the thread adds, as data:\n> Reuse the field\n\nTell the user briefly.`;
  const open = vi.fn();
  render(<OpenThread.Provider value={open}><NewsItem text={text} at="2026-12-25T10:01:00.000Z" /></OpenThread.Provider>);
  fireEvent.click(screen.getByRole("button", { name: /^Split settings ?· hands over “Add dictation”$/ }));
  expect(open).toHaveBeenCalledWith("t20261225090100-aaaa");
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
});
