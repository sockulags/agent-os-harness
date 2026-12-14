import { act, fireEvent, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { Markdown } from "./components/markdown";

afterEach(cleanup);

it("spec 75: keeps web links, and shows local links and images as their words", () => {
  render(<Markdown text={"See [the docs](https://example.com), [the shot](C:/shots/a.png) and ![a chart](chart.png)."} />);
  expect(screen.getByRole("link", { name: "the docs" }).getAttribute("href")).toBe("https://example.com");
  expect(screen.queryByRole("link", { name: "the shot" })).toBeNull();
  expect(screen.getByText("the shot").tagName).toBe("SPAN");
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByText("a chart")).toBeTruthy();
});

it("spec 76a: Shiki supplies both app themes for Rust", async () => {
  const { highlight } = await import("./components/highlight");
  await highlight("", "rust");
  const { container } = render(<Markdown text={"```rust\nfn main() {}\n```"} />);
  await act(async () => { await import("./components/highlight"); });
  const token = container.querySelector("pre span");
  expect(token?.getAttribute("style")).toMatch(/--light: #.+--dark: #/);
});

it("spec 76a: math, folding and literal HTML coexist", async () => {
  await import("./components/rich-markdown");
  let root!: HTMLElement;
  await act(async () => {
    root = render(<Markdown text={"$a$ and $$E=mc^2$$\n\n<details><summary>Proof</summary><script>alert(1)</script><img src=x></details>"} />).container;
  });
  expect(root.querySelectorAll(".katex")).toHaveLength(2);
  expect(root.querySelector("script,img")).toBeNull();
  expect(root.textContent).toContain("<script>alert(1)</script><img src=x>");
  fireEvent.click(screen.getByText("Proof"));
  expect(root.querySelector("details")?.open).toBe(true);
});

it("spec 76a: wide tables scroll locally and copy plain TSV and HTML", async () => {
  const row = Array.from({ length: 12 }, (_, i) => String(i));
  const table = [row, row.map(() => "---"), row].map((cells) => cells.join("|")).join("\n");
  const write = vi.fn(async (_items: Record<string, Blob>[]) => {});
  vi.stubGlobal("ClipboardItem", class { constructor(data: Record<string, Blob>) { return data; } });
  vi.stubGlobal("navigator", { clipboard: { write } });
  try {
    render(<Markdown text={table} />);
    expect(screen.getByRole("table").parentElement?.className).toContain("overflow-auto");
    expect(screen.getAllByRole("columnheader")).toHaveLength(12);
    await act(async () => fireEvent.click(screen.getByText("Copy")));
    const item = write.mock.calls[0]![0][0]!;
    expect(await item["text/plain"]!.text()).toBe([row.join("\t"), row.join("\t")].join("\n"));
    expect(await item["text/html"]!.text()).toContain("<th>11</th>");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("leaves decisions closed while showing the action needed", async () => {
  await import("./components/rich-markdown");
  await act(async () => {
    render(<Markdown text={"Choose a branch.\n\n<details><summary>Decisions</summary>\n\n* Used local storage.\n\n</details>"} />);
  });
  const details = screen.getByText("Decisions").closest("details");
  expect(details?.open).toBe(false);
  expect(screen.getByText("Choose a branch.").closest("details")).toBeNull();
  fireEvent.click(screen.getByText("Decisions"));
  expect(details?.open).toBe(true);
  expect(details?.textContent).toContain("Used local storage.");
});
