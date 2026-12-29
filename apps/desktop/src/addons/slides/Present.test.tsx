import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { AudienceSays } from "../../contracts/AudienceSays";
import type { AudienceShow } from "../../contracts/AudienceShow";
import { forgetFiles } from "../../files/buffer";
import FilePane from "../../files/FilePane";
import { sampleFiles } from "../../fixtures/sample-files";
import { AddonsContext } from "../useAddons";
import { slides } from ".";
import { readDeck } from "./deck";
import type * as Lines from "./line";
import { back, follow, forward, goTo, startAt } from "./place";
import { elapsed } from "./Speaker";
// The pane loads this when it is needed, which can take longer than a test waits.
import "./SlidesView";

const line = vi.hoisted(() => ({ told: [] as AudienceShow[], say: null as ((says: AudienceSays) => void) | null, closed: 0, two: false }));
vi.mock("./line", async (original) => ({
  ...await original<typeof Lines>(),
  openLine: async (hear: (says: AudienceSays) => void) => {
    if (!line.two) return null;
    line.say = hear;
    return { tell: (show: AudienceShow) => { line.told.push(show); }, turn: null, close: () => { line.closed++; } } satisfies Lines.Line;
  },
}));

const PATH = "docs/launch.slides.html";
const NOTES = "\n  <aside data-notes hidden>\n    <p>Say hello</p>\n  </aside>";

async function setup() {
  const listeners = new Set<(id: string) => void>();
  const files = sampleFiles((id) => listeners.forEach((listener) => listener(id)));
  files.contents[PATH] = files.contents[PATH]!.replace("<p>Plan for January</p>", `<p>Plan for January</p>${NOTES}`);
  render(
    <AddonsContext.Provider value={{ on: [slides] }}><FilePane thread="t" folder="/work" api={files} target={{ path: PATH }} agents={["codex"]} main="claude" changed={async () => []}
      onThreadChanged={(listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }} open={vi.fn()} close={vi.fn()} send={async () => true} attach={vi.fn()} /></AddonsContext.Provider>,
  );
  await screen.findByRole("region", { name: "Slide 1" });
  return files;
}
const present = () => act(async () => { fireEvent.click(screen.getByRole("button", { name: "Present" })); });
const press = (key: string, more = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key, ...more });
const show = () => screen.getByRole("dialog", { name: "Presentation" });
const titles = () => screen.getAllByRole("button", { name: /^Slide \d/ }).map((button) => button.getAttribute("aria-label"));

beforeEach(() => { localStorage.clear(); forgetFiles(); Object.assign(line, { told: [], say: null, closed: 0, two: false }); });
afterEach(cleanup);

it("goes through the steps and slides, and lifts the black screen first", () => {
  const deck = readDeck('<section>a</section><section><i data-step="1">b</i></section><section>c</section>');
  let place = forward(deck, startAt(0));
  expect(place).toMatchObject({ at: 1, step: 0, last: 0 });
  place = forward(deck, place);
  expect(place).toMatchObject({ at: 1, step: 1 });
  place = forward(deck, place);
  expect(forward(deck, place)).toBe(place);
  expect(back(deck, place)).toMatchObject({ at: 1, step: 1, last: null });
  expect(forward(deck, { ...place, at: 0, black: true })).toMatchObject({ at: 0, black: false });
  expect(goTo(deck, place, 99)).toMatchObject({ at: 2 });
  expect(goTo(deck, place, -1)).toMatchObject({ at: 0 });
  const moved = readDeck("<section>new</section><section>c</section><section>a</section>");
  expect(follow(deck, moved, startAt(0))).toMatchObject({ at: 2 });
  expect(follow(deck, moved, startAt(1))).toMatchObject({ at: 1 });
});

it("counts the time", () => {
  expect([0, 61_000, 3_725_000, -5].map(elapsed)).toEqual(["0:00", "1:01", "1:02:05", "0:00"]);
});

it("writes the speaker's notes in the file and takes them away again", async () => {
  const files = await setup();
  const before = files.contents[PATH]!;
  const field = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
  expect(field().value).toBe("Say hello");
  fireEvent.change(field(), { target: { value: "Say hello\nThen <wait>\n" } });
  fireEvent.blur(field());
  await waitFor(() => expect(files.contents[PATH]).toBe(before.replace("<p>Say hello</p>", "<p>Say hello</p>\n    <p>Then &lt;wait&gt;</p>")));
  expect(field().value).toBe("Say hello\nThen <wait>");
  fireEvent.change(field(), { target: { value: "" } });
  fireEvent.blur(field());
  await waitFor(() => expect(files.contents[PATH]).toBe(before.replace(NOTES, "")));
  press("z", { ctrlKey: true });
});

it("joins notes that are being written with what the agent changes", async () => {
  const files = await setup();
  const field = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
  fireEvent.change(field(), { target: { value: "Say hello loudly" } });
  await act(async () => { files.write("t", PATH, files.contents[PATH]!.replace("Plan for January", "Plan for May")); });
  await screen.findByText("Changed");
  expect(field().value).toBe("Say hello loudly");
  fireEvent.click(screen.getByRole("button", { name: "Next slide" }));
  await waitFor(() => expect(files.contents[PATH]).toContain("<p>Say hello loudly</p>"));
  expect(files.contents[PATH]).toContain("Plan for May");
  expect(field().value).toBe("");
});

it("shows the speaker notes and goes to a slide by its number", async () => {
  await setup();
  await present();
  expect(within(show()).queryByText("Say hello")).toBeNull();
  press("s");
  expect(within(show()).getByText("Say hello")).toBeTruthy();
  const notes = within(show()).getByRole("group", { name: "What to say" });
  press("+");
  expect(notes.style.fontSize).toBe("30px");
  press("3");
  expect(within(show()).getAllByText("Go to 3")).not.toHaveLength(0);
  press("Enter");
  expect(within(show()).getAllByText("3 of 3")).not.toHaveLength(0);
  expect(within(show()).getByText("That was the last slide")).toBeTruthy();
  press("b");
  expect(within(show()).getByText("The screen is black")).toBeTruthy();
  press("1");
  press("Escape");
  expect(show()).toBeTruthy();
  press("Escape");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("gives the audience's window its slides without notes, and follows its keys", async () => {
  line.two = true;
  await setup();
  await present();
  const slides = () => line.told.filter((show) => show.type === "slide");
  expect(slides()).toHaveLength(1);
  expect(slides()[0]!.html).toContain("Plan for January");
  expect(JSON.stringify(line.told)).not.toContain("Say hello");
  expect(within(show()).getByText("Say hello")).toBeTruthy();
  act(() => { for (const key of ["3", "Enter"]) line.say!({ type: "key", key, shift: false }); });
  expect(slides().at(-1)).toMatchObject({ html: null, place: { at: 2 } });
  act(() => line.say!({ type: "move", forward: false }));
  expect(slides().at(-1)).toMatchObject({ place: { at: 1, step: 2 } });
  await act(async () => line.say!({ type: "picture", path: "a.png" }));
  expect(line.told.at(-1)).toMatchObject({ type: "picture", path: "a.png", address: expect.stringMatching(/^data:/) });
  act(() => line.say!({ type: "closed" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(line.closed).toBe(1);
  expect(screen.getByRole("region", { name: "Slide 2" })).toBeTruthy();
});

it("reorders all slides with the keyboard as one step back", async () => {
  const files = await setup();
  const before = files.contents[PATH]!;
  press("o");
  const first = "Slide 1, The new checkout opens in three steps";
  expect(document.activeElement!.getAttribute("aria-label")).toBe(first);
  press("End", { ctrlKey: true });
  expect(titles()).toEqual(["Slide 1, Norway goes first", "Slide 2, We go back if orders fail", "Slide 3, The new checkout opens in three steps"]);
  expect(document.activeElement!.getAttribute("aria-label")).toBe(titles()[2]);
  expect(screen.getByText("Slide 1 is now slide 3 of 3")).toBeTruthy();
  await waitFor(() => expect(files.contents[PATH]).not.toBe(before));
  press("z", { ctrlKey: true });
  expect(titles()[0]).toBe(first);
  await waitFor(() => expect(files.contents[PATH]).toBe(before));
  press("ArrowLeft");
  fireEvent.click(document.activeElement!);
  expect(screen.getByRole("region", { name: "Slide 2" })).toBeTruthy();
});

it("marks what changed among all slides, and keeps showing the same slide while they move", async () => {
  const files = await setup();
  await act(async () => { files.write("t", PATH, files.contents[PATH]!.replace("Norway goes first", "Norway starts")); });
  await screen.findByRole("group", { name: "Changes in the file" });
  await present();
  press("g");
  expect(titles()[1]).toBe("Slide 2, Norway starts, changed");
  press("ArrowLeft");
  press("ArrowRight", { metaKey: true });
  press("Escape");
  expect(screen.queryByRole("group", { name: "All slides" })).toBeNull();
  // The slide that is shown is the second one now.
  expect(within(show()).getByText("2 of 3")).toBeTruthy();
});
