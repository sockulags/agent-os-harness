import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MediaFile } from "./contracts/MediaFile";
import { Markdown } from "./components/markdown";
import { MediaContext } from "./components/media";
import { DraftContext } from "./components/visual/choice";
import { PicturesContext, pictureNamed, withoutDrawn } from "./components/visual/pictures";
import { parsePart } from "./components/visual/spec";

const fence = (part: string, content: unknown) => `\`\`\`${part}\n${JSON.stringify(content)}\n\`\`\``;
const file = (path: string): MediaFile => ({ path, kind: "image", bytes: 1, shape: [800, 400] });
const STEPS = { title: "Nothing is lost", steps: [{ title: "Send", text: "It shows.", icon: "phone" }, { title: "Save" }, { title: "Read", icon: "unheard-of" }] };
const CHOICE = { title: "Mica is smoother", options: [{ name: "Mica", recommended: true, facts: { Speed: "Fast" } }, { name: "Acrylic", facts: { Speed: "Slow", Look: "Blurred" } }] };

let frames: FrameRequestCallback[] = [];
let now = 0;
/** Runs the clock until nothing moves. */
const rest = () => act(() => {
  for (let i = 0; frames.length && i < 500; i++) frames.splice(0).forEach((frame) => frame(now += 16));
});
beforeEach(() => {
  frames = [];
  now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("goes through steps by key and shows only the words of the step it is at", () => {
  render(<Markdown text={fence("steps", STEPS)} />);
  const slider = screen.getByRole("slider", { name: "Nothing is lost" });
  const words = () => screen.getAllByText(/^(Send|Save|Read)$/, { selector: "b" }).map((word) => word.parentElement!.style.visibility);
  expect(slider.getAttribute("aria-valuetext")).toBe("Send. It shows.");
  expect(words()).toEqual(["visible", "hidden", "hidden"]);
  expect(frames).toHaveLength(0);
  fireEvent.keyDown(slider, { key: "ArrowRight" });
  expect(slider.getAttribute("aria-valuetext")).toBe("Save");
  rest();
  expect(words()).toEqual(["hidden", "visible", "hidden"]);
  fireEvent.keyDown(slider, { key: "End" });
  fireEvent.keyDown(slider, { key: "ArrowRight" });
  rest();
  expect(slider.getAttribute("aria-valuenow")).toBe("3");
  expect(words()).toEqual(["hidden", "hidden", "visible"]);
});

it("comes to rest at the nearest step, and a finger that only lands moves nothing", () => {
  render(<Markdown text={fence("steps", STEPS)} />);
  const slider = screen.getByRole("slider");
  const point = (type: string, x: number, pointerType: string) => fireEvent(slider, Object.assign(new MouseEvent(type, { bubbles: true, clientX: x }), { pointerId: 1, pointerType }));
  point("pointerdown", 350, "touch");
  expect(frames).toHaveLength(0);
  point("pointercancel", 350, "touch");
  point("pointerdown", 350, "mouse");
  point("pointerup", 230, "mouse");
  rest();
  expect(slider.getAttribute("aria-valuenow")).toBe("2");
});

it("draws both pictures of a difference and leaves the rest under the message", () => {
  const files = [file("C:\\work\\shots\\old page.png"), file("C:\\work\\shots\\new.png"), file("C:\\work\\other.png")];
  const text = fence("difference", { title: "Calmer", before: { image: "shots/old page.png" }, after: { label: "Now", image: "./shots/new.png" } });
  render(<MediaContext value={{ src: (path: string) => `media:${path}`, thumbnails: 4 } as never}><PicturesContext value={files}><Markdown text={text} /></PicturesContext></MediaContext>);
  expect(screen.getByAltText("Before").getAttribute("src")).toBe("media:C:\\work\\shots\\old page.png");
  expect(screen.getByAltText("Now").getAttribute("src")).toBe("media:C:\\work\\shots\\new.png");
  expect(withoutDrawn(text, [{ folder: null, files, total: 3 }])).toEqual([{ folder: null, files: [files[2]], total: 1 }]);
  expect(withoutDrawn("Two pictures.", [{ folder: null, files, total: 3 }])[0]!.files).toHaveLength(3);
  expect(pictureNamed(files, "page.png")).toBeUndefined();
});

it("says which picture is missing", () => {
  render(<Markdown text={fence("difference", { title: "Calmer", before: { image: "a.png" }, after: { image: "b.png" } })} />);
  expect(screen.getByText("a.png was not found")).toBeTruthy();
});

it("names both amounts and the unit", () => {
  render(<Markdown text={fence("difference", { title: "Fewer", unit: "threads", before: { amount: 200 }, after: { label: "Now", amount: 40 } })} />);
  expect(screen.getByText("200").parentElement!.textContent).toBe("200 threads");
  const slider = screen.getByRole("slider", { name: "Before or Now" });
  fireEvent.keyDown(slider, { key: "ArrowRight" });
  expect(slider.getAttribute("aria-valuetext")).toBe("55% Before, 45% Now");
});

it("puts a picked option in the message field, swaps it, takes it out and keeps other words", () => {
  function Thread() {
    const [draft, setDraft] = useState("Good.");
    return <DraftContext value={{ draft, setDraft, focus: () => undefined }}><Markdown text={fence("choice", CHOICE)} /><output>{draft}</output></DraftContext>;
  }
  render(<Thread />);
  const field = screen.getByRole("status");
  const mica = screen.getByRole("button", { name: /^Mica/ }), acrylic = screen.getByRole("button", { name: /^Acrylic/ });
  expect(mica.textContent).toContain("Look–");
  fireEvent.click(mica);
  expect(field.textContent).toBe("Good.\nMica");
  fireEvent.click(acrylic);
  expect(field.textContent).toBe("Good.\nAcrylic");
  expect(acrylic.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(acrylic);
  expect(field.textContent).toBe("Good.");
});

it("only shows the options where there is no message field", () => {
  render(<Markdown text={fence("choice", CHOICE)} />);
  expect(screen.getByText("Mica")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

it("shows no half-written content while the agent writes, and the reason when the content is wrong", () => {
  const { container, rerender } = render(<Markdown live text={'```steps\n{"title":"Noth'} />);
  expect(container.textContent).toBe("Drawing…");
  rerender(<Markdown text={fence("steps", { title: "One", steps: [{ title: "Only" }] })} />);
  expect(screen.getByText("Steps holds 2 to 7 steps.")).toBeTruthy();
});

it.each([
  ["steps", {}, "title is missing"],
  ["difference", { title: "A", before: { amount: 1 }, after: { image: "a.png" } }, "both be images"],
  ["difference", { title: "A", before: { amount: 0 }, after: { amount: 0 } }, "no difference"],
  ["difference", { title: "A", before: { amount: "12" }, after: { amount: 1 } }, "amount that is a number"],
  ["choice", { title: "A", options: [{ name: "B" }, { name: "B" }] }, "share a name"],
] as const)("refuses a %s that does not hold together", (part, content, reason) => {
  expect(() => parsePart(part, JSON.stringify(content))).toThrow(reason);
});
