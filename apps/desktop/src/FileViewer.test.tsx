import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { parseDelimited } from "./components/delimited";
import { FileRow, MediaContext } from "./components/media";
import { RenderContext } from "./components/render-frame";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function openFile(name: string, text = "", tableRows = 5000) {
  const media = {
    src: (path: string) => "media://" + path, open: vi.fn(), reveal: vi.fn(),
    previewHtml: vi.fn(async () => "stored-id"), thumbnails: 4, tableRows,
  };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(text)));
  render(
    <RenderContext.Provider value={{ thread: "thread-id", maxHeight: 1200, src: (id) => "render://" + id, log: vi.fn() }}>
      <MediaContext.Provider value={media}>
        <FileRow file={{ path: "C:/files/" + name, bytes: 42, kind: "file" }} />
      </MediaContext.Provider>
    </RenderContext.Provider>,
  );
  fireEvent.click(screen.getByRole("button"));
  return media;
}

describe("spec 76d file previews", () => {
  it("counts ten thousand data rows, retaining the first five thousand", () => {
    const input = ["number,square", ...Array.from({ length: 10000 }, (_, i) => [i, i * i].join(","))].join("\r\n");
    const table = parseDelimited(input, ",", 5000);
    expect(table.total).toBe(10000);
    expect(table.rows).toHaveLength(5000);
    expect(table.rows.at(-1)).toEqual(["4999", "24990001"]);
  });

  it("handles a BOM, multiline values, escaped quotes, separators and trailing empty cells", () => {
    const input = '\uFEFFa,b,c\r\n"line\nbreak","""quoted"",",\r\n';
    expect(parseDelimited(input, ",", 10)).toEqual({
      headers: ["a", "b", "c"], rows: [["line\nbreak", '"quoted",', ""]], total: 1,
    });
    expect(() => parseDelimited('a\n"oops', ",", 10)).toThrow(/row 2/);
  });

  it.each([["csv", ","], ["tsv", "\t"]])("limits and sorts the displayed %s rows numerically", async (ext, sep) => {
    openFile("file." + ext, ["Value,Name", "10,A", "2,B", "1,C"].join("\n").replaceAll(",", sep), 2);
    expect(await screen.findByText("2 of 3 rows")).toBeTruthy();
    const table = screen.getByRole("table");
    const column = within(table).getByRole("button", { name: "Value" });
    fireEvent.click(column);
    expect(table.querySelector("tbody td")?.textContent).toBe("2");
    expect(table.querySelectorAll("tbody tr")).toHaveLength(2);
    fireEvent.click(column);
    expect(table.querySelector("tbody td")?.textContent).toBe("10");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lets WebView2 display a PDF from the media protocol", () => {
    const media = openFile("report.PDF");
    expect(within(screen.getByRole("dialog")).getByTitle("report.PDF").getAttribute("src")).toBe("media://C:/files/report.PDF");
    expect(media.open).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("renders Markdown, keeping raw HTML inert", async () => {
    openFile("report.md", "# Weather\n\n<script>no()</script>");
    expect(await screen.findByRole("heading", { name: "Weather" })).toBeTruthy();
    expect(screen.getByRole("dialog").querySelector("script")).toBeNull();
  });

  it("stores HTML before opening it in the sandbox", async () => {
    const media = openFile("chart.html");
    expect(media.previewHtml).toHaveBeenCalledWith("thread-id", "C:/files/chart.html");
    const frame = await within(screen.getByRole("dialog")).findByTitle("chart.html");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("src")).toBe("render://stored-id");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("selects the TypeScript grammar by extension", async () => {
    openFile("index.ts", "const value: number = 1");
    expect(await screen.findByText("typescript")).toBeTruthy();
    expect(screen.getByRole("dialog").querySelector("pre")?.textContent).toContain("const value");
  });

  it.each(["mp3", "ogg", "wav", "m4a"])("opens an audio player for %s", (ext) => {
    const name = "song." + ext;
    openFile(name);
    expect(screen.getByRole("dialog").querySelector("audio[controls]")?.getAttribute("src")).toBe("media://C:/files/" + name);
  });

  it.each(["budget.xlsx", "report.docx", "talk.pptx", "archive.zip", "unknown"])("delegates %s to the system", (name) => {
    const media = openFile(name);
    expect(media.open).toHaveBeenCalledWith("C:/files/" + name);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
