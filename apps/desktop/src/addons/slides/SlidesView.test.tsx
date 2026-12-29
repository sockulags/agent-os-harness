import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { forgetFiles } from "../../files/buffer";
import FilePane from "../../files/FilePane";
import { sampleFiles } from "../../fixtures/sample-files";
import { AddonsContext } from "../useAddons";
import { slides } from ".";
// The pane loads this when it is needed, which can take longer than a test waits.
import "./SlidesView";

const PATH = "docs/launch.slides.html";

async function setup(contents?: Record<string, string>) {
  const listeners = new Set<(id: string) => void>();
  const files = sampleFiles((id) => listeners.forEach((listener) => listener(id)), contents);
  const send = vi.fn(async (_text: string) => true);
  const attach = vi.fn();
  const pane = (
    <AddonsContext.Provider value={{ on: [slides] }}><FilePane thread="t" folder="/work" api={files} target={{ path: PATH }} agents={["codex"]} main="claude" changed={async () => []}
      onThreadChanged={(listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }} open={vi.fn()} close={vi.fn()} send={send} attach={attach} /></AddonsContext.Provider>
  );
  const { unmount } = render(pane);
  await screen.findByRole("region", { name: "Slide 1" });
  const go = (number: number) => {
    const at = () => Number(/\d+$/.exec(screen.getByRole("region", { name: /^Slide / }).getAttribute("aria-label")!)![0]);
    while (at() !== number) fireEvent.click(screen.getByRole("button", { name: at() < number ? "Next slide" : "Previous slide" }));
  };
  const slide = (number: number) => screen.getByRole("region", { name: `Slide ${number}` });
  const page = (number: number) => within(slide(number)).getByTitle<HTMLIFrameElement>(/^Slide/).contentDocument!;
  return { files, send, attach, go, slide, page, unmount };
}
const agentWrites = (files: ReturnType<typeof sampleFiles>, from: string, to: string) => act(async () => { files.write("t", PATH, files.contents[PATH]!.replace(from, to)); });

beforeEach(() => { localStorage.clear(); forgetFiles(); });
afterEach(cleanup);

it("comments on what is marked on a slide", async () => {
  const { send, go, slide, page } = await setup();
  go(2);
  fireEvent.click(page(2).querySelector("h2")!);
  fireEvent.click(within(slide(2)).getByRole("button", { name: "Comment" }));
  const box = within(slide(2)).getByRole("textbox", { name: "Comment" });
  fireEvent.change(box, { target: { value: "@Codex say why " } });
  expect(page(2).querySelector("h2")!.hasAttribute("data-squad-noted")).toBe(true);
  fireEvent.keyDown(box, { key: "Enter" });
  await waitFor(() => expect(send).toHaveBeenCalled());
  for (const part of [`${PATH}, slide 2 (line 24)`, "> Norway goes first", "say why", 'provider "codex"']) expect(send.mock.calls[0]![0]).toContain(part);
});

it("puts the marked part in the message", async () => {
  const { attach, slide, page } = await setup();
  fireEvent.click(page(1).querySelector("p")!);
  fireEvent.click(within(slide(1)).getByRole("button", { name: "Add to message" }));
  expect(attach).toHaveBeenCalledWith(`@${PATH}:20 (slide 1)`);
});

it("writes on the slide, saves to the file and takes it back", async () => {
  const { files, slide, page } = await setup();
  const before = files.contents[PATH]!;
  fireEvent.click(page(1).querySelector("h1")!);
  fireEvent.click(within(slide(1)).getByRole("button", { name: "Edit text" }));
  const title = page(1).querySelector("h1")!;
  title.firstChild!.nodeValue = "Checkout < January";
  fireEvent.keyDown(title, { key: "Enter" });
  await waitFor(() => expect(files.contents[PATH]).toBe(before.replace("The new checkout opens in three steps", "Checkout &lt; January")));
  expect(page(1).querySelector("h1")!.textContent).toBe("Checkout < January");
  fireEvent.keyDown(page(1).querySelector("h1")!, { key: "z", ctrlKey: true });
  await waitFor(() => expect(files.contents[PATH]).toBe(before));
  const again = page(1).querySelector("h1")!;
  fireEvent.doubleClick(again);
  again.firstChild!.nodeValue = "Never mind";
  fireEvent.keyDown(again, { key: "Escape" });
  expect(page(1).querySelector("h1")!.textContent).toBe("The new checkout opens in three steps");
});

it("keeps what is being written when the panel closes", async () => {
  const { files, page, unmount } = await setup();
  const title = page(1).querySelector("h1")!;
  fireEvent.doubleClick(title);
  title.firstChild!.nodeValue = "Half a wo";
  unmount();
  await waitFor(() => expect(files.contents[PATH]).toContain("<h1>Half a wo</h1>"));
});

it("shows the agent's changes on their slides and lets the user undo one", async () => {
  const { files, go, slide, page } = await setup();
  go(2);
  await agentWrites(files, "Norway goes first", "Norway starts");
  await agentWrites(files, "\n</body>", "<section><h2>Questions</h2></section>\n\n</body>");
  expect(await within(slide(2)).findByText("Changed")).toBeTruthy();
  go(1);
  expect(within(slide(1)).queryByRole("button", { name: "Keep" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Previous change" }));
  expect(within(slide(4)).getByText("New slide")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Next change" }));
  fireEvent.click(within(slide(2)).getByRole("button", { name: "Show before" }));
  expect(page(2).querySelector("h2")!.textContent).toBe("Norway goes first");
  fireEvent.click(within(slide(2)).getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(files.contents[PATH]).toContain("Norway goes first"));
  expect(page(2).querySelector("h2")!.textContent).toBe("Norway goes first");
  go(4);
  fireEvent.click(within(slide(4)).getByRole("button", { name: "Keep" }));
  expect(screen.queryByRole("group", { name: "Changes in the file" })).toBeNull();
  expect(files.contents[PATH]).toContain("Questions");
});

it("asks about changes that are not on one slide", async () => {
  const { files } = await setup();
  await agentWrites(files, "#1f6f54", "#7a2e8a");
  expect(await screen.findByText("The design of all slides changed")).toBeTruthy();
  const last = files.contents[PATH]!;
  await agentWrites(files, last.slice(last.lastIndexOf("<section>"), last.lastIndexOf("</section>") + 11), "");
  expect(await screen.findByText("Removed: We go back if orders fail")).toBeTruthy();
});

it("moves a slide and presents from there", async () => {
  const { files, slide } = await setup();
  fireEvent.click(within(slide(1)).getByRole("button", { name: "More for slide 1" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Move later" }));
  await waitFor(() => expect(files.contents[PATH]!.indexOf("Norway goes first")).toBeLessThan(files.contents[PATH]!.indexOf("three steps")));
  fireEvent.click(screen.getByRole("button", { name: "Present" }));
  const show = screen.getByRole("dialog", { name: "Presentation" });
  expect(within(show).getByText("2 of 3")).toBeTruthy();
  fireEvent.keyDown(window, { key: "ArrowRight" });
  fireEvent.keyDown(window, { key: "ArrowRight" });
  expect(within(show).getByText("3 of 3")).toBeTruthy();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Presentation" })).toBeNull();
});

it("goes from slide to slide with the arrow keys", async () => {
  const { slide, page } = await setup();
  fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
  fireEvent.click(page(2).querySelector("h2")!);
  // What is marked moves, so the arrows go on through the slides when nothing is.
  fireEvent.keyDown(page(2).querySelector("h2")!, { key: "ArrowRight" });
  expect(slide(2)).toBeTruthy();
  fireEvent.keyDown(page(2).querySelector("h2")!, { key: "Escape" });
  fireEvent.keyDown(page(2).querySelector("h2")!, { key: "ArrowRight" });
  expect(within(slide(3)).getByText("3 of 3")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Next slide" })).toHaveProperty("disabled", true);
  fireEvent.doubleClick(page(3).querySelector("h2")!);
  fireEvent.keyDown(page(3).querySelector("h2")!, { key: "ArrowLeft" });
  expect(slide(3)).toBeTruthy();
});

it("brings things in one click at a time and goes back the same way", async () => {
  await setup();
  fireEvent.click(screen.getByRole("button", { name: "Present" }));
  const show = screen.getByRole("dialog", { name: "Presentation" });
  const press = (key: string) => fireEvent.keyDown(window, { key });
  const on = () => within(show).getAllByTitle<HTMLIFrameElement>(/^Slide/).at(-1)!.contentDocument!.querySelectorAll("[data-squad-on]").length;
  press("ArrowRight");
  expect(within(show).getByText("2 of 3")).toBeTruthy();
  expect(on()).toBe(0);
  press("ArrowRight");
  expect(on()).toBe(1);
  press("ArrowRight");
  expect(on()).toBe(3);
  press("ArrowRight");
  expect(within(show).getByText("3 of 3")).toBeTruthy();
  press("ArrowLeft");
  expect(within(show).getByText("2 of 3")).toBeTruthy();
  expect(on()).toBe(3);
  press("ArrowLeft");
  expect(on()).toBe(1);
});

it("moves what is marked with the arrow keys, doubles it and takes it away", async () => {
  const { files, page } = await setup();
  const before = files.contents[PATH]!;
  const press = (key: string, more = {}) => fireEvent.keyDown(page(1).querySelector("p")!, { key, ...more });
  fireEvent.click(page(1).querySelector("p")!);
  press("ArrowRight");
  press("ArrowDown", { shiftKey: true });
  await waitFor(() => expect(files.contents[PATH]).toContain('<p style="translate: 0px 10px">Plan for January</p>'));
  press("z", { ctrlKey: true });
  press("z", { ctrlKey: true });
  await waitFor(() => expect(files.contents[PATH]).toBe(before));
  press("d", { ctrlKey: true });
  await waitFor(() => expect(files.contents[PATH]).toBe(before.replace("  <p>Plan for January</p>\n", "  <p>Plan for January</p>\n  <p>Plan for January</p>\n")));
  press("Delete");
  await waitFor(() => expect(files.contents[PATH]).toBe(before));
});

it("adds a sound beside the deck and says when a file does not fit", async () => {
  const { files, page, slide } = await setup();
  // There is no layout here, so words take no room.
  page(1).defaultView!.eval("Range.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0 })");
  const drop = (...added: File[]) => fireEvent.drop(slide(1), { dataTransfer: { types: ["Files"], files: added } });
  await act(async () => drop(new File(["a"], "Theme song.mp3")));
  await waitFor(() => expect(files.contents[PATH]).toMatch(/ {2}<audio src="launch-media\/Theme-song\.mp3" controls style="position: absolute; [^"]+"><\/audio>\n<\/section>/));
  expect(files.contents["docs/launch-media/Theme-song.mp3"]).toBeDefined();
  expect(page(1).querySelector("[data-squad-sound]")!.hasAttribute("data-squad-picked")).toBe(true);
  await act(async () => drop(new File(["a"], "notes.txt")));
  expect(await screen.findByText(/notes\.txt is not a picture/)).toBeTruthy();
});

const CHART = `<style data-style="Mine">h2 { color: red; }</style>
<section class="chart">
  <h2>Orders</h2>
  <figure data-chart="column">
    <table>
      <tr><th></th><th>A</th></tr>
      <tr><th>Norway</th><td>12</td></tr>
      <tr><th>Sweden</th><td>18</td></tr>
    </table>
  </figure>
</section>
`;

it("changes the numbers of a chart while the slide shows them, as one change", async () => {
  const { files, slide, page } = await setup({ [PATH]: CHART });
  const words = () => [...page(1).querySelectorAll("svg text")].map((node) => node.textContent);
  expect(words()).toEqual(["12", "18", "Norway", "Sweden"]);
  fireEvent.doubleClick(page(1).querySelector("svg path")!);
  const cell = (name: string) => within(slide(1)).getByRole("textbox", { name });
  fireEvent.change(cell("Sweden, A"), { target: { value: "25" } });
  expect(words()).toContain("25");
  fireEvent.keyDown(cell("Sweden, A"), { key: "Enter" });
  fireEvent.change(cell("Row 3, A"), { target: { value: "x" } });
  expect(within(slide(1)).getByText(/is not a number/)).toBeTruthy();
  fireEvent.keyDown(cell("Row 3, A"), { key: "z", ctrlKey: true });
  fireEvent.keyDown(cell("Row 3, A"), { key: "z", ctrlKey: true });
  expect(within(slide(1)).queryByRole("textbox", { name: "Row 3, A" })).toBeNull();
  expect(files.contents[PATH]).toBe(CHART);
  fireEvent.click(within(slide(1)).getByRole("button", { name: "Done" }));
  await waitFor(() => expect(files.contents[PATH]).toContain("<td>25</td>"));
  expect(files.contents[PATH]).toContain("<svg");
  // The agent changes the table and forgets the drawing. The next edit brings it up to date.
  await agentWrites(files, "<td>12</td>", "<td>77</td>");
  await waitFor(() => expect(words()).toContain("77"));
  expect(files.contents[PATH]).not.toContain(">77</text>");
  fireEvent.doubleClick(page(1).querySelector("h2")!);
  page(1).querySelector("h2")!.firstChild!.nodeValue = "All orders";
  fireEvent.keyDown(page(1).querySelector("h2")!, { key: "Enter" });
  await waitFor(() => expect(files.contents[PATH]).toContain(">77</text>"));
});

it("keeps new numbers when the panel closes, and leaves them when cancelled", async () => {
  const { files, slide, page, unmount } = await setup({ [PATH]: CHART });
  const change = (value: string) => {
    fireEvent.click(page(1).querySelector("figure")!);
    fireEvent.click(within(slide(1)).getByRole("button", { name: "Edit numbers" }));
    fireEvent.change(within(slide(1)).getByRole("textbox", { name: "Norway, A" }), { target: { value } });
  };
  change("40");
  fireEvent.keyDown(within(slide(1)).getByRole("textbox", { name: "Norway, A" }), { key: "Escape" });
  expect([...page(1).querySelectorAll("svg text")].map((node) => node.textContent)).toContain("12");
  change("41");
  unmount();
  await waitFor(() => expect(files.contents[PATH]).toContain("<td>41</td>"));
  expect(files.contents[PATH]).toContain(">41</text>");
});

it("saves the look of a deck, shows it in another style and takes both back", async () => {
  const { files, slide } = await setup({ [PATH]: CHART });
  const saved = (name: string) => files.contents[`/home/you/.harness/slide-styles/${name}.slides.html`];
  const menu = async (name: string) => {
    fireEvent.click(within(slide(1)).getByRole("button", { name: "More for slide 1" }));
    fireEvent.click(await screen.findByRole("menuitem", { name }));
  };
  const name = async (value: string) => fireEvent.change(await screen.findByRole("textbox", { name: "Name of the style" }), { target: { value } });
  await menu("Save as style");
  await name("  Our  shop ");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText(/^Saved as the style Our shop\./)).toBeTruthy();
  expect(saved("Our shop")).toContain('data-style="Our shop"');
  await menu("Save as style");
  await name("our shop");
  expect(screen.getByRole("button", { name: "Replace" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  await menu("Change style");
  fireEvent.click(await screen.findByRole("radio", { name: "Squad" }));
  expect(files.contents[PATH]).toBe(CHART);
  fireEvent.click(screen.getByRole("button", { name: "Use this style" }));
  await waitFor(() => expect(files.contents[PATH]).toContain('data-style="Squad"'));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(files.contents[PATH]).toBe(CHART));

  await menu("Change style");
  const more = async (style: string, item: string) => {
    fireEvent.click(await screen.findByRole("button", { name: `More for ${style}` }));
    fireEvent.click(await screen.findByRole("menuitem", { name: item }));
  };
  await more("Our shop", "Rename");
  await name("Board");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByRole("radio", { name: "Board" })).toBeTruthy();
  expect(saved("Our shop")).toBeUndefined();
  await more("Board", "Remove");
  await waitFor(() => expect(saved("Board")).toBeUndefined());
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  await waitFor(() => expect(saved("Board")).toContain('data-style="Board"'));
});

it("asks the agent to move slides that have a design of their own", async () => {
  const { send, slide } = await setup();
  fireEvent.click(within(slide(1)).getByRole("button", { name: "More for slide 1" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Change style" }));
  fireEvent.click(await screen.findByRole("radio", { name: "Squad" }));
  fireEvent.click(screen.getByRole("button", { name: "Ask the agent" }));
  await waitFor(() => expect(send).toHaveBeenCalled());
  expect(send.mock.calls[0]![0]).toContain("styles/squad.html in the slides skill");
});

it("keeps two edits apart that end when the panel closes", async () => {
  const { files, page, slide, unmount } = await setup();
  const title = page(1).querySelector("h1")!;
  const before = files.contents[PATH]!;
  fireEvent.change(within(slide(1)).getByRole("textbox", { name: "Notes" }), { target: { value: "Say hello to everyone" } });
  fireEvent.doubleClick(title);
  title.firstChild!.nodeValue = "X";
  unmount();
  await waitFor(() => expect(files.contents[PATH]).toContain("Say hello to everyone"));
  expect(files.contents[PATH]).toContain("<h1>X</h1>");
  expect(files.contents[PATH]!.slice(files.contents[PATH]!.indexOf("</section>"))).toBe(before.slice(before.indexOf("</section>")));
});

it("does not put words on another slide when the agent removes the one they were for", async () => {
  const { files, page } = await setup();
  const title = page(1).querySelector("h1")!;
  fireEvent.doubleClick(title);
  title.firstChild!.nodeValue = "My own words";
  const now = files.contents[PATH]!;
  const without = now.slice(0, now.indexOf("<section>")) + now.slice(now.indexOf("</section>") + "</section>".length);
  await act(async () => { files.write("t", PATH, without); });
  await screen.findByText("1 of 2");
  fireEvent.keyDown(title, { key: "Enter" });
  expect(await screen.findByText(/You wrote: “My own words”/)).toBeTruthy();
  expect(files.contents[PATH]).toBe(without);
});

it("replaces the sound that was chosen, also when something before it goes", async () => {
  const line = "  <p>Old line</p>\n";
  const { files, page, slide } = await setup({ [PATH]: `<body>\n<section>\n  <h1>Title</h1>\n${line}  <audio src="a.mp3" controls></audio>\n  <p>Keep me</p>\n</section>\n</body>\n` });
  let come!: (path: string) => void;
  files.put = () => new Promise((resolve) => { come = resolve; });
  fireEvent.click(page(1).querySelector("[data-squad-sound]")!);
  fireEvent.click(within(slide(1)).getByRole("button", { name: "Replace" }));
  fireEvent.change(slide(1).querySelector('input[type="file"]')!, { target: { files: [new File(["x"], "new.mp3", { type: "audio/mpeg" })] } });
  await waitFor(() => expect(come).toBeTruthy());
  await agentWrites(files, line, "");
  await waitFor(() => expect(page(1).body.textContent).not.toContain("Old line"));
  await act(async () => { come("docs/launch-media/new.mp3"); });
  await waitFor(() => expect(files.contents[PATH]).toMatch(/<audio [^>]*src="launch-media\/new.mp3"/));
  expect(files.contents[PATH]).toContain("<p>Keep me</p>");
});

it("shows a picture anew when the agent drew it again under the same name", async () => {
  const { files, page } = await setup();
  let drawn = "data:image/png;base64,AAAA";
  files.picture = async () => drawn;
  await agentWrites(files, "</h1>", '</h1><img src="shop.png">');
  const shown = () => page(1).querySelector("img")?.getAttribute("src");
  await waitFor(() => expect(shown()).toBe(drawn));
  drawn = "data:image/png;base64,BBBB";
  fireEvent.focus(window);
  await waitFor(() => expect(shown()).toBe(drawn), { timeout: 4000 });
});
