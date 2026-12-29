import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { App } from "@/App";
import { forgetFiles } from "@/files/buffer";
import { sampleFiles } from "@/fixtures/sample-files";
import { SAMPLE_THREAD } from "@/fixtures/sample-thread";
import { api } from "@/fixtures/threadApi";
import { toBase64 } from "./import/baked";
import { slidesBeside } from "./import/bring";
// Loaded before the tests, so that none of them waits for it.
import "./SlidesFile";

const TALK = "docs/partner-talk.pptx";
const SLIDES = "docs/partner-talk.slides.html";
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

function setup() {
  const files = sampleFiles();
  const view: typeof SAMPLE_THREAD = { ...SAMPLE_THREAD, turnRunning: false, queued: [], items: [{ type: "agent", text: `See \`${TALK}\`.`, at: "", media: [], diffs: [] }] };
  render(<App initial={{ kind: "thread", id: SAMPLE_THREAD.meta.id }} api={api(view, { files, addons: async () => ({ slides: true, handsFree: false }) })} />);
  return files;
}
const openTalk = async () => fireEvent.click(await screen.findByRole("button", { name: TALK }));
const press = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));

beforeEach(() => { localStorage.clear(); forgetFiles(); });
afterEach(cleanup);

it("makes slides beside the PowerPoint file, which stays as it is, and says once what is missing", async () => {
  const files = setup();
  const before = files.contents[TALK];
  await openTalk();
  await press("Open as slides");
  await screen.findByRole("button", { name: "Present" });
  expect(files.contents[SLIDES]).toContain("A shop that opens in one day");
  expect(files.contents[TALK]).toBe(before);
  expect(screen.getByRole("region", { name: "Could not be brought along" }).textContent).toContain("Objects from other programs (slide 3)");
  await press("Close this list");
  expect(screen.queryByRole("region", { name: "Could not be brought along" })).toBeNull();
});

it("asks when there are slides already, and never writes over them", async () => {
  const files = setup();
  files.contents[SLIDES] = "<section><h1>Mine</h1></section>";
  await openTalk();
  await screen.findByRole("button", { name: "Open the slides" });
  await press("Make new slides");
  await screen.findByRole("button", { name: "Present" });
  expect(files.contents[SLIDES]).toBe("<section><h1>Mine</h1></section>");
  expect(files.contents["docs/partner-talk-2.slides.html"]).toContain("A shop that opens in one day");
});

it("opens the slides that are there without reading the PowerPoint file", async () => {
  const files = setup();
  const presentation = vi.spyOn(files.addons.slides, "presentation");
  files.contents[SLIDES] = "<section><h1>Mine</h1></section>";
  await openTalk();
  await press("Open the slides");
  await screen.findByRole("button", { name: "Present" });
  expect(presentation).not.toHaveBeenCalled();
});

it("says what is wrong with a damaged file, leaves nothing behind and can be tried again", async () => {
  const files = setup();
  files.contents[TALK] = toBase64(new Uint8Array([1, 2, 3]));
  await openTalk();
  await press("Open as slides");
  await waitFor(() => expect(screen.getByText(/cannot be read/)).toBeTruthy());
  expect(files.contents[SLIDES]).toBeUndefined();
  expect(screen.getByRole("button", { name: "Open as slides" })).toBeTruthy();
});

it("names the slides after the file", () => {
  expect([slidesBeside("a\\Talk.PPTX"), slidesBeside("Talk.pptx", 3)]).toEqual(["a/Talk.slides.html", "Talk-3.slides.html"]);
});
