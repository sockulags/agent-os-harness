import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { MediaContext, type MediaActions } from "../../components/media";
import { forgetFiles } from "../../files/buffer";
import FilePane from "../../files/FilePane";
import { sampleFiles } from "../../fixtures/sample-files";
import { AddonsContext } from "../useAddons";
import { slides } from ".";

// Without a layout there is nothing to measure, so what is written stands in here.
const exported = vi.hoisted(() => ({ missing: [] as string[], fails: false }));
vi.mock("./export", () => ({
  toPowerPoint: async () => {
    if (exported.fails) throw new Error("Slide 2 cannot be drawn.");
    return { bytes: new Uint8Array(), missing: exported.missing, still: 1 };
  },
}));

async function setup(folder: string, more: object = {}) {
  const files = Object.assign(sampleFiles(), more);
  const media = { src: (path: string) => path, open: vi.fn(), reveal: vi.fn(), thumbnails: 4, tableRows: 10, previewHtml: async () => "" } satisfies MediaActions;
  render(<MediaContext.Provider value={media}>
    <AddonsContext.Provider value={{ on: [slides] }}><FilePane thread="t" folder={folder} api={files} target={{ path: "docs/launch.slides.html" }} agents={[]} main="claude" changed={async () => []} open={vi.fn()} close={vi.fn()} send={async () => true} attach={vi.fn()} /></AddonsContext.Provider>
  </MediaContext.Provider>);
  await screen.findByRole("region", { name: "Slide 1" });
  const choose = async (kind: string) => {
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: kind }));
  };
  return { files, media, choose };
}

// The view loads on its first use, and on a busy computer that takes longer than a test waits.
beforeAll(() => import("./SlidesFile"));
beforeEach(() => { localStorage.clear(); forgetFiles(); exported.missing = []; exported.fails = false; });
afterEach(cleanup);

it("saves PowerPoint beside the deck and opens it from there", async () => {
  exported.missing = ["shop.png"];
  const { files, media, choose } = await setup("C:\\work");
  await choose("PowerPoint");
  expect(await screen.findByText(/Saved as docs\/launch\.pptx/)).toBeTruthy();
  expect(screen.getByText(/shop\.png/)).toBeTruthy();
  expect(screen.getByText(/One film is only a picture there/)).toBeTruthy();
  expect(files.contents["docs/launch.pptx"]).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  expect(media.open).toHaveBeenCalledWith("C:\\work\\docs\\launch.pptx");
  fireEvent.click(screen.getByRole("button", { name: "Show in folder" }));
  expect(media.reveal).toHaveBeenCalledWith("C:\\work\\docs\\launch.pptx");
  fireEvent.click(screen.getByRole("button", { name: "Hide" }));
  expect(screen.queryByText(/Saved as/)).toBeNull();
});

it("says what went wrong and can be tried again", async () => {
  exported.fails = true;
  const { choose } = await setup("/work");
  await choose("PowerPoint");
  expect((await screen.findByRole("alert")).textContent).toBe("Slide 2 cannot be drawn.");
  exported.fails = false;
  await choose("PowerPoint");
  expect(await screen.findByText(/Saved as/)).toBeTruthy();
});

it("lays every slide out for print and takes them away again", async () => {
  let pages: string[] = [];
  let title = "";
  vi.spyOn(window, "print").mockImplementation(() => {
    pages = [...document.querySelectorAll<HTMLIFrameElement>(".slides-to-print iframe")].map((frame) => frame.contentDocument!.querySelector("[data-squad-shown] :is(h1, h2)")!.textContent!);
    title = document.title;
    window.dispatchEvent(new Event("afterprint"));
  });
  const { choose } = await setup("/work");
  await choose("PDF");
  await waitFor(() => expect(title).toBe("launch"));
  expect(pages).toEqual(["The new checkout opens in three steps", "Norway goes first", "We go back if orders fail"]);
  await waitFor(() => expect(document.querySelector(".slides-to-print")).toBeNull());
  expect(document.title).not.toBe("launch");
});
