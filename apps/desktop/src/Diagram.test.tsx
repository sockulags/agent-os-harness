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
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("spec 76b: a syntax error keeps the original code and shows the reason", async () => {
  await diagram("broken");
  expect(screen.getByText("broken")).toBeTruthy();
  expect(screen.getByText("Missing arrow")).toBeTruthy();
});
