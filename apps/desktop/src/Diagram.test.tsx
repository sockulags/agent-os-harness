import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import mermaid from "mermaid";
import { Markdown } from "./components/markdown";

vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async (_id: string, source: string) => {
      if (source === "broken") throw new Error("Missing arrow");
      return { svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>Test</text></svg>' };
    }),
  },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  document.documentElement.classList.remove("dark");
});

async function diagram(source: string) {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  render(<Markdown text={"```mermaid\n" + source + "\n```"} />);
  await act(async () => { await vi.dynamicImportSettled(); });
}

it.each(["flowchart LR\nA-->B", "sequenceDiagram\nA->>B: Ping"])("spec 76b: renders %s with the current palette", async (source) => {
  await diagram(source);
  expect(mermaid.render).toHaveBeenCalledWith(expect.any(String), source);
  expect(mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({ securityLevel: "strict", themeVariables: expect.objectContaining({ darkMode: false }) }));
  expect(screen.getByAltText("Diagram").getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
  await act(async () => { document.documentElement.classList.add("dark"); });
  expect(mermaid.initialize).toHaveBeenLastCalledWith(expect.objectContaining({ themeVariables: expect.objectContaining({ darkMode: true }) }));
});

it("spec 76b: zoom, copy source and save the rendered SVG", async () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const writeText = vi.fn(async () => {});
  const writer = { write: vi.fn(), close: vi.fn() };
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  vi.stubGlobal("showSaveFilePicker", async () => ({ createWritable: async () => writer }));
  const source = "flowchart LR\nA-->B";
  await diagram(source);
  fireEvent.click(screen.getByLabelText("Open diagram"));
  fireEvent.click(screen.getByLabelText("Zoom in"));
  expect(screen.getByText("125%")).toBeTruthy();
  await act(async () => {
    fireEvent.click(screen.getByText("Copy source"));
    fireEvent.click(screen.getByText("Save as SVG"));
  });
  expect(writeText).toHaveBeenCalledWith(source);
  expect(writer.write).toHaveBeenCalledWith(expect.stringContaining("<svg"));
  expect(writer.close).toHaveBeenCalledOnce();
  expect(screen.getByRole("dialog", { name: "Diagram viewer" }).style.position).toBe("fixed");
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("keeps SVG markup in an image, applies theme tokens and uses its accessible text", async () => {
  const source = '<svg viewBox="0 0 10 10"><title>Orders</title><desc>Up by two</desc><script>alert(1)</script><path fill="currentColor"/></svg>';
  render(<Markdown text={"```svg\n" + source + "\n```"} />);
  const image = screen.getByAltText("Up by two") as HTMLImageElement;
  expect(image.src).toMatch(/^data:image\/svg\+xml/);
  expect(document.querySelector("script")).toBeNull();
  expect(screen.getByText("Orders")).toBeTruthy();
  await act(async () => { document.documentElement.classList.add("dark"); });
  expect(decodeURIComponent(image.src)).toContain("color-scheme: dark");
  expect(mermaid.render).not.toHaveBeenCalled();
});

it("keeps invalid SVG and ordinary HTML as code", () => {
  render(<Markdown text={"```svg\n<svg>\n```\n\n```html\n<iframe></iframe>\n```"} />);
  expect(screen.getByText("Invalid SVG markup.")).toBeTruthy();
  expect(document.querySelector("iframe, img")).toBeNull();
});

it("spec 76b: a syntax error keeps the original code and shows the reason", async () => {
  await diagram("broken");
  expect(screen.getByText("broken")).toBeTruthy();
  expect(screen.getByText("Missing arrow.")).toBeTruthy();
});

it("a diagram still being written shows as text and is drawn once the reply is complete", async () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const source = "flowchart LR\n  A --> B";
  const { container, rerender } = render(<Markdown live text={"```mermaid\n" + source.slice(0, 15)} />);
  rerender(<Markdown live text={"```mermaid\n" + source + "\n```"} />);
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(mermaid.render).not.toHaveBeenCalled();
  expect(container.querySelector("pre")?.textContent).toBe(source);
  rerender(<Markdown text={"```mermaid\n" + source + "\n```"} />);
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(mermaid.render).toHaveBeenCalledWith(expect.any(String), source);
});

it("lays out a diagram block in the thread's width and opens it in a movable window", async () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  const source = JSON.stringify({ title: "Order flow", nodes: [{ id: "a", label: "Cart" }, { id: "b", label: "Checkout", accent: true }], edges: ["a -> b: next"] });
  const text = "```diagram\n" + source + "\n```";
  const { container, rerender } = render(<Markdown live text={text} />);
  expect(container.querySelector("pre")?.textContent).toBe(source);
  expect(container.querySelector("img")).toBeNull();
  rerender(<Markdown text={text} />);
  const image = await screen.findByAltText("Order flow") as HTMLImageElement;
  const svg = decodeURIComponent(image.src.slice(image.src.indexOf(",") + 1));
  expect(svg).toContain("Checkout");
  expect(svg).toContain("@font-face");
  expect(parseFloat(image.style.width)).toBeLessThanOrEqual(720);
  expect(screen.getByText("Order flow", { selector: "p" })).toBeTruthy();
  expect(mermaid.render).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Open diagram"));
  expect(screen.getByRole("dialog", { name: "Diagram viewer" })).toBeTruthy();
  expect(screen.getByLabelText("Fit")).toBeTruthy();
});

it("shows a broken diagram block as code with the reason", async () => {
  render(<Markdown text={'```diagram\n{"nodes": [{"id": "a"}], "edges": ["a -> z"]}\n```'} />);
  expect(await screen.findByText(/"z", which is not a node id/)).toBeTruthy();
  expect(document.querySelector("img")).toBeNull();
});
