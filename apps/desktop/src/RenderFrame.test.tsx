import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RenderContext, RenderFrame } from "./components/render-frame";
import { VisualPinContext } from "./components/visual-pin";
import { Markdown } from "./components/markdown";

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute("style");
  document.documentElement.classList.remove("dark");
});

function setup() {
  const log = vi.fn();
  const src = (id: string) => "http://render.localhost/" + id;
  render(
    <RenderContext.Provider value={{ thread: "thread", maxHeight: 600, src, log }}>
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
  it("exposes inline controls only to the matching frame and copies its HTML without injecting it", async () => {
    const source = vi.fn(async () => "<b>Copy this snippet</b>");
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    try {
      render(<RenderContext.Provider value={{ thread: "thread", maxHeight: 600, src: () => "about:blank", source, log: vi.fn() }}>
        <RenderFrame id="plot" title="Forecast" height={320} />
      </RenderContext.Provider>);
      const frame = screen.getByTitle("Forecast") as HTMLIFrameElement;
      const hover = (sender: Window) => fireEvent(window, new MessageEvent("message", { source: sender, data: { type: "hover", active: true } }));
      hover(window);
      expect(frame.parentElement?.hasAttribute("data-frame-hover")).toBe(false);
      hover(frame.contentWindow!);
      expect(frame.parentElement?.hasAttribute("data-frame-hover")).toBe(true);
      fireEvent.pointerMove(document.body);
      expect(frame.parentElement?.hasAttribute("data-frame-hover")).toBe(false);
      fireEvent.click(screen.getByLabelText("Copy HTML"));
      expect(await screen.findByLabelText("Copied")).toBeTruthy();
      expect(source).toHaveBeenCalledWith("thread", "plot");
      expect(writeText).toHaveBeenCalledWith("<b>Copy this snippet</b>");
      expect(screen.queryByText("Copy this snippet")).toBeNull();
    } finally { vi.unstubAllGlobals(); }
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

  it("isolates scripts and clamps only its own frame's size", () => {
    const { frame, message } = setup();
    expect(frame.src).toBe("http://render.localhost/plot");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.style.height).toBe("320px");
    message({ type: "height", height: 900 }, window);
    message({ type: "height", height: "bad" });
    expect(frame.style.height).toBe("320px");
    message({ type: "height", height: 900 });
    expect(frame.style.height).toBe("600px");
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
    await act(async () => { document.documentElement.classList.add("dark"); });
    expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ dark: true }), "*");
  });

  it("reports bounded, distinct errors only from the reply", () => {
    const { message, log } = setup();
    message({ type: "error", message: "other frame" }, window);
    message({ type: "error", message: "bad axis" });
    message({ type: "error", message: "bad axis" });
    expect(log).toHaveBeenCalledExactlyOnceWith("plot", ["bad axis"]);
    for (let n = 0; n < 20; n++) message({ type: "error", message: n + "x".repeat(900) });
    expect(log).toHaveBeenCalledTimes(10);
    expect(log.mock.calls[1]![1][0]).toHaveLength(512);
  });

  it("keeps the same live document when expanded and when Escape comes from the frame", () => {
    const { frame, message } = setup();
    const dialog = screen.getByRole("dialog") as HTMLDialogElement;
    dialog.showModal = vi.fn(() => { dialog.open = true; });
    dialog.close = vi.fn(() => { dialog.open = false; });
    fireEvent.click(screen.getByText("Open full window"));
    expect(dialog.showModal).toHaveBeenCalledOnce();
    expect(frame.style.height).toBe("");
    message({ type: "escape" });
    expect(dialog.close).toHaveBeenCalledOnce();
    expect(screen.getByTitle("Forecast")).toBe(frame);
    expect(frame.style.height).toBe("320px");
  });
});
