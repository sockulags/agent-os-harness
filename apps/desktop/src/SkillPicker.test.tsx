import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { App } from "./App";
import type { SkillInfo } from "./contracts/SkillInfo";
import type { ThreadView } from "./contracts/ThreadView";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";
import { asksForProof, skillProblem, slashAt, splitSkills } from "./lib/skills";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const skill = (id: string, name: string): SkillInfo =>
  ({ id, name, description: `About ${name}`, source: "Harness", enabled: true, draft: false, versions: 1, github: null });
const rows = [skill("global:present", "present"), skill("global:review", "review"), skill("project:1", "review")];

async function composer(kind: "new" | "thread", view: ThreadView = { ...SAMPLE_THREAD, turnRunning: false }) {
  const calls = api(view, { skills: async () => rows });
  render(<App api={calls} initial={kind === "new" ? { kind } : { kind, id: SAMPLE_META.id }} />);
  const field = await screen.findByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: "/pre" } });
  await screen.findByRole("option", { name: /present/ });
  fireEvent.change(field, { target: { value: "" } });
  return { calls, field, type: (value: string) => fireEvent.change(field, { target: { value } }) };
}

describe.each(["new", "thread"] as const)("skills in the composer of a %s", (kind) => {
  it("offers a skill in the middle of a sentence and marks it in the draft", async () => {
    const { field, type } = await composer(kind);
    type("Compare them with /pre");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field.value).toBe("Compare them with /present ");
    expect(screen.queryByRole("listbox", { name: "Skills" })).toBeNull();
    expect(document.querySelector("[data-skill-mark]")!.textContent).toBe("/present");
    expect(document.getElementById(field.getAttribute("aria-describedby")!)!.textContent).toBe("/present: About present");
  });

  it("says what a skill does while the pointer is on its name", async () => {
    const { field, type } = await composer(kind);
    type("Compare with /present now");
    const mark = document.querySelector("[data-skill-mark]")!;
    mark.getClientRects = () => [new DOMRect(100, 10, 60, 20)] as unknown as DOMRectList;
    fireEvent.mouseMove(field, { clientX: 20, clientY: 15 });
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.mouseMove(field, { clientX: 120, clientY: 15 });
    expect(screen.getByRole("tooltip").textContent).toBe("/presentAbout present");
    fireEvent.mouseLeave(field);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.click(field, { clientX: 120, clientY: 15 });
    expect(screen.getByRole("tooltip")).toBeTruthy();
    fireEvent.keyDown(field, { key: "x" });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("opens the list with a slash after text and leaves saving to the start of a message", async () => {
    const { type } = await composer(kind);
    type("Look /");
    const list = screen.getByRole("listbox", { name: "Skills" });
    expect(within(list).getByRole("option", { name: /present/ })).toBeTruthy();
    expect(within(list).queryByRole("option", { name: /save-skill/ })).toBeNull();
  });

  it("says so when the first word is no skill, or is the name of two", async () => {
    const { type } = await composer(kind);
    type("/presnt a flow");
    expect(screen.getByText(/\/presnt is not a Harness skill/)).toBeTruthy();
    type("/review this");
    expect(screen.getByText(/More than one skill is called \/review/)).toBeTruthy();
    type("/rev");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "/global:reviewAbout review", "/project:1About review",
    ]);
  });
});

it("marks the skill in the sent message and sends the text unchanged", async () => {
  const sent = { type: "user" as const, at: SAMPLE_META.createdAt, text: "Show it with /present, not /etc/hosts", attachments: [], steered: false };
  const { calls, field, type } = await composer("thread", { ...SAMPLE_THREAD, turnRunning: false, items: [sent] });
  await waitFor(() => expect(document.querySelectorAll("[data-skill]")).toHaveLength(1));
  expect(document.querySelector("[data-skill]")!.parentElement!.textContent).toBe(sent.text);
  fireEvent.click(document.querySelector("[data-skill]")!);
  expect(await screen.findByText("About present")).toBeTruthy();
  type("Again with /present please");
  fireEvent.keyDown(field, { key: "Enter" });
  expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "Again with /present please", []);
});

describe("reading skills in a text", () => {
  const known = new Set(["present", "global:review", "save-skill"]);
  const names = (text: string) => splitSkills(text, known).flatMap((part) => part.skill ?? []);
  it("finds names between spaces and leaves paths, unknown names and late saves alone", () => {
    expect(names("/present a, then /global:review: b (see /present).")).toEqual(["present", "global:review", "present"]);
    expect(names("/present/file and x/present and /other and /save-skill x")).toEqual([]);
    expect(names("/save-skill x")).toEqual(["save-skill"]);
    const text = "One /present\n/present!  end";
    expect(splitSkills(text, known).map((part) => part.text).join("")).toBe(text);
  });
  it("only completes the word the caret ends", () => {
    expect(slashAt("a /pre", 6)).toEqual({ start: 2, query: "pre" });
    expect(slashAt("a /pre b", 6)).toEqual({ start: 2, query: "pre" });
    expect(slashAt("a /present", 6)).toBeNull();
    expect(slashAt("src/pre", 7)).toBeNull();
  });
  it("says nothing before the skills have loaded", () => {
    expect(skillProblem("/present x", [])).toBeNull();
  });
  it("knows a request for proof from the user only", () => {
    expect(asksForProof([{ type: "user", text: "Now /proof please" }])).toBe(true);
    expect(asksForProof([{ type: "agent", text: "/proof" }, { type: "user", text: "proof" }])).toBe(false);
  });
});
