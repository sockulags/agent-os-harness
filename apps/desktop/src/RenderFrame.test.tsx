import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RenderContext, RenderFrame } from "./components/render-frame";
import { VisualPinContext } from "./components/visual-pin";
import { Markdown } from "./components/markdown";

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  document.documentElement.classList.remove("dark");
});

function setup() {
  const log = vi.fn();
  const src = (id: string) => "http://render.localhost/" + id;
  render(
    <RenderContext.Provider value={{ thread: "thread", maxHeight: 600, src, ...{ log } }}>
      <RenderFrame id="plot" title="Forecast" height={320} />
    </RenderContext.Provider>,
  );
  const frame = screen.getByTitle("Forecast") as HTMLIFrameElement;
  const message = (data: unknown, source = frame.contentWindow) => {
    fireEvent(window, new MessageEvent("message", { source, data }));
  };
  return { frame, message, log };
}

describe("Spec 76c visual replies", () => {
  it("exposes inline controls only to the matching frame and copies the page as a PNG", async () => {
    const png = new Blob(["png"], { type: "image/png" });
    const write = vi.fn(async (items: { types: Record<string, Promise<Blob>> }[]) => { await items[0]!.types["image/png"]; });
    vi.stubGlobal("navigator", { clipboard: { write } });
    vi.stubGlobal("ClipboardItem", class { constructor(public types: Record<string, Promise<Blob>>) {} });
    try {
      render(<RenderContext.Provider value={{ thread: "thread", maxHeight: 600, src: () => "about:blank" }}>
        <RenderFrame id="plot" title="Forecast" height={320} />
      </RenderContext.Provider>);
      const frame = screen.getByTitle("Forecast") as HTMLIFrameElement;
      const reply = (data: unknown, source: Window = frame.contentWindow!) => fireEvent(window, new MessageEvent("message", { source, data }));
      vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation((data: { type?: string; id?: string }) => {
        if (data?.type !== "snapshot") return;
        queueMicrotask(() => {
          reply({ type: "snapshot", id: "other", png: new Blob(["no"]) });
          reply({ type: "snapshot", id: data.id, png: new Blob(["no"]) }, window);
          reply({ type: "snapshot", id: data.id, png });
        });
      });
      const hover = (sender: Window) => fireEvent(window, new MessageEvent("message", { source: sender, data: { type: "hover", active: true } }));
      const visual = frame.closest("[data-kind=render]")!;
      hover(window);
      expect(visual.hasAttribute("data-frame-hover")).toBe(false);
      hover(frame.contentWindow!);
      expect(visual.hasAttribute("data-frame-hover")).toBe(true);
      fireEvent.pointerMove(document.body);
      expect(visual.hasAttribute("data-frame-hover")).toBe(false);
      fireEvent.click(screen.getByLabelText("Copy image"));
      expect(await screen.findByLabelText("Copied")).toBeTruthy();
      expect(await write.mock.calls[0]![0][0]!.types["image/png"]).toBe(png);
    } finally { vi.unstubAllGlobals(); }
  });

  it("reports a page that cannot draw itself as a failed copy", async () => {
    vi.stubGlobal("navigator", { clipboard: { write: async (items: { types: Record<string, Promise<Blob>> }[]) => { await items[0]!.types["image/png"]; } } });
    vi.stubGlobal("ClipboardItem", class { constructor(public types: Record<string, Promise<Blob>>) {} });
    try {
      const { frame, message } = setup();
      vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation((data: { type?: string; id?: string }) => {
        if (data?.type === "snapshot") queueMicrotask(() => message({ type: "snapshot", id: data.id, error: "tainted" }));
      });
      fireEvent.click(screen.getByLabelText("Copy image"));
      expect(await screen.findByLabelText("Copy failed")).toBeTruthy();
    } finally { vi.unstubAllGlobals(); }
  });

  it("zooms a page in its window through the page's own bridge", () => {
    const { frame, message } = setup();
    const post = vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(() => undefined);
    fireEvent.click(screen.getByTitle("Open in a window"));
    const toolbar = screen.getByRole("toolbar", { name: "Page view" });
    expect(toolbar.closest("[role=dialog]")).toBeTruthy();
    for (const [name, action] of [["Zoom in", "in"], ["Zoom out", "out"], ["Fit", "fit"], ["Reset zoom", "reset"]]) {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(post).toHaveBeenLastCalledWith({ type: "view", action }, "*");
    }
    fireEvent.keyDown(window, { key: "=", ctrlKey: true });
    expect(post).toHaveBeenLastCalledWith({ type: "view", action: "in" }, "*");
    message({ type: "zoom", zoom: 3 }, window);
    message({ type: "zoom", zoom: 1.5 });
    expect(screen.getByRole("button", { name: "Reset zoom" }).textContent).toBe("150%");
  });

  it("pins one visual at a time without remounting its document or nesting controls", () => {
    function Thread({ showImage }: { showImage: boolean }) {
      const [pinned, pin] = useState<string | null>(null);
      const [panel, setPanel] = useState<HTMLDivElement | null>(null);
      return (
        <VisualPinContext.Provider value={{ pinned, pin, panel }}>
          {pinned && <div ref={setPanel} aria-label="Pinned panel" />}
          <RenderFrame id="plot" title="Forecast" height={320} />
          {showImage && <Markdown text={"```svg\n<svg><title>Results</title></svg>\n```"} />}
        </VisualPinContext.Provider>
      );
    }
    const { rerender } = render(<Thread showImage />);
    const frame = screen.getByTitle("Forecast") as HTMLIFrameElement;
    const initial = frame.contentWindow;
    fireEvent.click(screen.getAllByLabelText("Pin visual")[0]!);
    expect(frame.closest("[data-pinned-visual]")).toBeTruthy();
    expect(frame.contentWindow).toBe(initial);
    fireEvent.click(screen.getByLabelText("Unpin visual"));
    expect(screen.queryByLabelText("Pinned panel")).toBeNull();
    expect(frame.contentWindow).toBe(initial);
    fireEvent.click(screen.getAllByLabelText("Pin visual")[0]!);
    fireEvent.click(screen.getByLabelText("Pin visual"));
    expect(screen.getByAltText("Results").closest("[data-pinned-visual]")).toBeTruthy();
    expect(frame.closest("[data-pinned-visual]")).toBeNull();
    expect(screen.getAllByLabelText("Unpin visual")).toHaveLength(1);
    rerender(<Thread showImage={false} />);
    expect(screen.queryByLabelText("Pinned panel")).toBeNull();
    expect(screen.getByTitle("Forecast")).toBe(frame);
  });

  it("isolates scripts and grows to its own page's height without inner scrollbars", () => {
    const { frame, message } = setup();
    expect(frame.src).toBe("http://render.localhost/plot");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("scrolling")).toBe("no");
    expect(frame.style.height).toBe("320px");
    message({ type: "height", height: 900 }, window);
    message({ type: "height", height: "bad" });
    expect(frame.style.height).toBe("320px");
    message({ type: "height", height: 500 });
    expect(frame.style.height).toBe("500px");
    expect(screen.queryByText("Show all")).toBeNull();
    // Taller than media.renderMaxHeight: the page stays whole, folded behind Show all.
    message({ type: "height", height: 900 });
    expect(frame.style.height).toBe("900px");
    expect((frame.parentElement as HTMLElement).style.height).toBe("600px");
    fireEvent.click(screen.getByText("Show all"));
    expect((frame.parentElement as HTMLElement).style.height).toBe("");
    message({ type: "height", height: 0 });
    expect(frame.style.height).toBe("80px");
  });

  it("passes theme tokens on load and on a live change", async () => {
    const { frame } = setup();
    const post = vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(() => undefined);
    document.documentElement.style.setProperty("--chart-6", "coral");
    fireEvent.load(frame);
    expect(post).toHaveBeenCalledWith(expect.objectContaining({
      type: "theme", dark: false, variables: expect.objectContaining({ "--chart-6": "coral" }),
    }), "*");
    expect(post).toHaveBeenCalledWith({ type: "mode", inline: true }, "*");
    await act(async () => { document.documentElement.classList.add("dark"); });
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: "theme", dark: true }), "*");
  });

  it("ignores raw console events even if a legacy log callback is present", () => {
    const { message, log } = setup();
    message({ type: "error", message: "other frame" }, window);
    message({ type: "error", message: "bad axis" });
    message({ type: "error", message: "bad axis" });
    message({ type: "error", message: "Authorization: Bearer fixture-private-value" });
    for (let n = 0; n < 20; n++) message({ type: "error", message: n + "x".repeat(900) });
    expect(log).not.toHaveBeenCalled();
  });

  it("opens the same live document in a movable window and closes on Escape from the frame", () => {
    const { frame, message } = setup();
    const post = vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(() => undefined);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByTitle("Open in a window"));
    const window_ = screen.getByRole("dialog", { name: "Forecast" });
    expect(window_.style.position).toBe("fixed");
    expect(frame.closest("[role=dialog]")).toBe(window_);
    expect(frame.style.height).toBe("");
    expect(post).toHaveBeenCalledWith({ type: "mode", inline: false }, "*");
    // Dragging the title bar moves the window; the frame keeps running.
    const left = parseFloat(window_.style.left);
    const bar = screen.getByTitle("Maximize").parentElement!;
    fireEvent.pointerDown(bar, { button: 0, clientX: 300, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(bar, { clientX: 340, clientY: 130, pointerId: 1 });
    fireEvent.pointerUp(bar, { pointerId: 1 });
    expect(parseFloat(window_.style.left)).toBe(left + 40);
    message({ type: "escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTitle("Forecast")).toBe(frame);
    expect(frame.style.height).toBe("320px");
  });
});

it("opens a page at the height it had last time", () => {
  const page = () => render(<RenderFrame id="plot" title="Forecast" height={320} />);
  page();
  const frame = screen.getByTitle<HTMLIFrameElement>("Forecast");
  expect(frame.style.height).toBe("320px");
  act(() => { window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data: { type: "height", height: 411.2 } })); });
  cleanup();
  page();
  expect(screen.getByTitle<HTMLIFrameElement>("Forecast").style.height).toBe("412px");
});
