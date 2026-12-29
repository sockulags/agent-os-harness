import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { App } from "@/App";
import { forgetFiles } from "@/files/buffer";
import { sampleFiles } from "@/fixtures/sample-files";
import { SAMPLE_THREAD } from "@/fixtures/sample-thread";
import { api } from "@/fixtures/threadApi";
import { slides } from "./slides";
import { AddonsPage } from "./AddonsPage";
import { AddonsProvider } from "./useAddons";
// The app loads these when they are needed, which can take longer than a test waits.
import "@/files/FilePane";
import "./slides/SlidesFile";
import "./hands-free/HandsFree";

const DECK = "docs/launch.slides.html";
const TALK = "docs/partner-talk.pptx";
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

/** The app keeps the choice, as the settings do. */
function settings(on: boolean) {
  let chosen = { slides: on, handsFree: false };
  return {
    addons: async () => chosen,
    changeSetting: vi.fn(async (_key: string, value: string) => { chosen = { ...chosen, slides: value === "true" }; }),
    /** As when the user chooses on another device. */
    elsewhere: (value: boolean) => { chosen = { ...chosen, slides: value }; window.dispatchEvent(new Event("focus")); },
  };
}
const toggle = () => screen.findByRole("switch", { name: "Slides" });

beforeEach(() => { localStorage.clear(); forgetFiles(); });
afterEach(cleanup);

it("shows nothing of an add-on that is off, and all of it as soon as it is on", async () => {
  const kept = settings(false);
  const view: typeof SAMPLE_THREAD = { ...SAMPLE_THREAD, turnRunning: false, queued: [], items: [{ type: "agent", text: `See \`${DECK}\` and \`${TALK}\`.`, at: "", media: [], diffs: [] }] };
  render(<App initial={{ kind: "thread", id: SAMPLE_THREAD.meta.id }} api={api(view, { files: sampleFiles(), ...kept })} />);
  fireEvent.click(await screen.findByRole("button", { name: DECK }));
  const pane = await screen.findByRole("complementary", { name: "File" });
  // Without the add-on the file is what it is in any project: HTML.
  await waitFor(() => expect(pane.querySelector(".cm-content")?.textContent).toContain("<section"));
  expect(within(pane).queryByRole("button", { name: "Present" })).toBeNull();
  expect(screen.queryByRole("button", { name: TALK })).toBeNull();

  kept.elsewhere(true);
  await within(pane).findByRole("button", { name: "Present" });
  await screen.findByRole("button", { name: TALK });

  kept.elsewhere(false);
  await waitFor(() => expect(within(pane).queryByRole("button", { name: "Present" })).toBeNull());
  expect(pane.querySelector(".cm-content")?.textContent).toContain("<section");
});

it("turns an add-on on and off", async () => {
  const kept = settings(false);
  const app = api(SAMPLE_THREAD, kept);
  render(<AddonsProvider api={app}><AddonsPage /></AddonsProvider>);
  await waitFor(async () => expect((await toggle()).hasAttribute("disabled")).toBe(false));
  fireEvent.click(await toggle());
  await waitFor(async () => expect((await toggle()).getAttribute("aria-checked")).toBe("true"));
  expect(kept.changeSetting).toHaveBeenLastCalledWith("addons.slides", "true", "Slides turned on");
  await waitFor(() => expect((screen.getAllByRole("listitem")[0]!).getAttribute("aria-busy")).toBe("false"));
  fireEvent.click(await toggle());
  await waitFor(async () => expect((await toggle()).getAttribute("aria-checked")).toBe("false"));
});

it("leaves the keyboard in the settings when slides show behind them", async () => {
  const view: typeof SAMPLE_THREAD = { ...SAMPLE_THREAD, turnRunning: false, queued: [], items: [{ type: "agent", text: `See \`${DECK}\`.`, at: "", media: [], diffs: [] }] };
  render(<App initial={{ kind: "thread", id: SAMPLE_THREAD.meta.id }} api={api(view, { files: sampleFiles(), ...settings(false) })} />);
  fireEvent.click(await screen.findByRole("button", { name: DECK }));
  await screen.findByRole("complementary", { name: "File" });
  fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
  fireEvent.click(await screen.findByRole("button", { name: "Add-ons" }));
  const slidesSwitch = await toggle();
  await waitFor(() => expect(slidesSwitch.hasAttribute("disabled")).toBe(false));
  slidesSwitch.focus();
  fireEvent.click(slidesSwitch);
  await screen.findByRole("region", { name: "Slide 1", hidden: true });
  expect(document.activeElement).toBe(slidesSwitch);
});

it("says why an add-on could not be turned on, and stays off", async () => {
  const kept = { ...settings(false), changeSetting: async () => { throw new Error("The settings file is locked."); } };
  render(<AddonsProvider api={api(SAMPLE_THREAD, kept)}><AddonsPage /></AddonsProvider>);
  await waitFor(async () => expect((await toggle()).hasAttribute("disabled")).toBe(false));
  fireEvent.click(await toggle());
  await screen.findByText(/The settings file is locked/);
  expect((await toggle()).getAttribute("aria-checked")).toBe("false");
});

it("has a button in the thread list and keys only for what is on", async () => {
  let chosen = { slides: false, handsFree: false };
  render(<App api={api(SAMPLE_THREAD, { files: sampleFiles(), addons: async () => chosen })} />);
  await screen.findByRole("button", { name: "Open settings" });
  fireEvent.keyDown(window, { key: "j", ctrlKey: true });
  expect(screen.queryByRole("button", { name: "Hands-free" })).toBeNull();
  chosen = { slides: false, handsFree: true };
  fireEvent.focus(window);
  fireEvent.click(await screen.findByRole("button", { name: "Hands-free" }));
  await screen.findByRole("complementary", { name: "Hands-free" });
  chosen = { slides: false, handsFree: false };
  fireEvent.focus(window);
  await waitFor(() => expect(screen.queryByRole("complementary", { name: "Hands-free" })).toBeNull());
  expect(screen.queryByRole("button", { name: "Hands-free" })).toBeNull();
});

it("knows which files are slides", () => {
  expect(["a.slides.html", "docs/A.Slides.HTM", "a.html", "slides.html"].map(slides.file!.shows)).toEqual([true, true, false, false]);
  expect(["a.pptx", "a.ppt", "a.slides.html"].map(slides.opener!.opens)).toEqual([true, false, false]);
});
