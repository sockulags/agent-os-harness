import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { ViewerApp } from "./ViewerApp";
import { Diagram } from "./components/diagram";
import { MediaGroups } from "./components/media";
import { RenderFrame } from "./components/render-frame";
import { ThreadResults } from "./components/thread-results";
import { SAMPLE_THREAD } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";
import { loadFiles } from "./pages/composeState";
import { read, write } from "./pages/localDraft";
import { receiveAnnotation } from "./pages/useThreadFiles";

const scope = { thread: SAMPLE_THREAD.meta.id, tableRows: SAMPLE_THREAD.tableRows };
const picture = { path: "C:/files/one.png", kind: "image" as const, bytes: 42 };
const csv = { path: "C:/files/table.csv", kind: "file" as const, bytes: 128 };
const source = "<svg><title>Results</title><circle r='5'/></svg>";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("opens only the selected result and leaves the inline page running", async () => {
  const openViewer = vi.fn(async () => {});
  render(
    <ThreadResults api={api(SAMPLE_THREAD, { openViewer })} view={SAMPLE_THREAD} onError={vi.fn()}>
      <MediaGroups groups={[{ folder: null, files: [picture, csv], total: 2 }]} />
      <RenderFrame id="plot" title="Forecast" height={200} />
      <Diagram language="svg" source={source} />
    </ThreadResults>,
  );
  const initial = (screen.getByTitle("Forecast") as HTMLIFrameElement).contentWindow;
  fireEvent.click(screen.getByTitle(csv.path));
  fireEvent.click(screen.getByAltText("one.png"));
  fireEvent.click(screen.getByRole("button", { name: "Open in a window" }));
  fireEvent.click(await screen.findByLabelText("Open diagram"));
  expect(openViewer.mock.calls).toEqual([
    [{ ...scope, title: "table.csv", content: { type: "file", path: csv.path } }],
    [{ ...scope, title: "one.png", content: { type: "gallery", files: [picture], start: 0, total: 1 } }],
    [{ ...scope, title: "Forecast", content: { type: "page", id: "plot" } }],
    [{ ...scope, title: "Results", content: { type: "diagram", language: "svg", source } }],
  ]);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect((screen.getByTitle("Forecast") as HTMLIFrameElement).contentWindow).toBe(initial);
});

it("keeps a full document sandboxed and sends only the display mode when it is ready", () => {
  const close = vi.fn();
  render(<ViewerApp api={api()} close={close} request={{ ...scope, title: "Forecast", content: { type: "page", id: "plot" } }} />);
  const frame = screen.getByTitle("Forecast") as HTMLIFrameElement;
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  const post = vi.spyOn(frame.contentWindow!, "postMessage");
  const message = (type: string) => fireEvent(window, new MessageEvent("message", {
    source: frame.contentWindow, data: { type, standalone: true },
  }));
  message("ready");
  fireEvent.load(frame);
  expect(frame.hasAttribute("data-standalone")).toBe(true);
  expect(post).toHaveBeenCalledWith({ type: "mode", inline: false }, "*");
  expect(post).not.toHaveBeenCalledWith(expect.objectContaining({ type: "theme" }), "*");
  message("escape");
  expect(close).toHaveBeenCalledOnce();
});

it("pages through a native gallery with the keyboard and closes only that viewer", () => {
  const close = vi.fn();
  const files = [picture, { ...picture, path: "C:/files/two.png" }];
  render(<ViewerApp api={api()} close={close} request={{
    ...scope, title: "one.png", content: { type: "gallery", files, start: 0, total: 2 },
  }} />);
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.keyDown(window, { key: "ArrowRight" });
  expect(screen.getByText("2 / 2")).toBeTruthy();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(close).toHaveBeenCalledOnce();
});

it("opens a diagram embedded in a Markdown viewer for the original thread", async () => {
  const openViewer = vi.fn(async () => {});
  vi.stubGlobal("fetch", async () => ({ ok: true, text: async () => ["```svg", source, "```"].join("\n") }));
  render(<ViewerApp api={api(SAMPLE_THREAD, { openViewer })} close={vi.fn()} request={{
    ...scope, title: "doc.md", content: { type: "file", path: "C:/files/doc.md" },
  }} />);
  fireEvent.click(await screen.findByLabelText("Open diagram"));
  expect(openViewer).toHaveBeenCalledWith({
    ...scope, title: "Results", content: { type: "diagram", language: "svg", source },
  });
});

it("explains a window launch failure and keeps the result available", async () => {
  const onError = vi.fn();
  const openViewer = vi.fn().mockRejectedValue(new Error("System limit"));
  render(
    <ThreadResults api={api(SAMPLE_THREAD, { openViewer })} view={SAMPLE_THREAD} onError={onError}>
      <RenderFrame id="plot" title="Forecast" height={200} />
    </ThreadResults>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open in a window" }));
  expect(await screen.findByRole("dialog", { name: "Forecast" })).toBeTruthy();
  expect(onError).toHaveBeenCalledWith(expect.stringContaining("System limit"));
});

it("returns annotations to the originating draft even after switching threads", () => {
  write("harness.thread.origin.draft", "Existing");
  write("harness.thread.current.draft", "Other");
  receiveAnnotation({ thread: "origin", file: picture, note: "See here" });
  expect(read("harness.thread.origin.draft")).toBe("Existing\n\nSee here");
  expect(loadFiles("origin", String).map(entry => entry.file)).toEqual([picture]);
  expect(read("harness.thread.current.draft")).toBe("Other");
  expect(loadFiles("current", String)).toEqual([]);
});
