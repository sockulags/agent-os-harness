import { act, fireEvent, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { Markdown, MarkdownCache } from "./components/markdown";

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

it("renders the current source and safe links when returning to a cached conversation", () => {
  const page = (id: string, text: string) => <MarkdownCache size={2}><Markdown key={id} text={text} /></MarkdownCache>;
  const source = "Read [the docs](https://example.com) or [a local file](C:/notes.txt).\n\n- [x] Reviewed";
  const { rerender } = render(page("one", source));
  rerender(page("two", "Another conversation"));
  expect(screen.queryByRole("link")).toBeNull();
  rerender(page("one", source));
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(screen.getByRole("link").getAttribute("href")).toBe("https://example.com");
  expect(screen.getByText("a local file").tagName).toBe("SPAN");
  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(true);
  rerender(page("one", "Updated"));
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByText("Updated")).toBeTruthy();
});

it("renders even when a nested Markdown tree cannot be cloned", () => {
  const page = (id: string, text: string) => <MarkdownCache size={1}><Markdown key={id} text={text} /></MarkdownCache>;
  const { rerender } = render(page("one", "**First**"));
  const clone = vi.spyOn(globalThis, "structuredClone").mockImplementation(() => { throw new RangeError("Deep tree"); });
  try {
    rerender(page("two", "**First**"));
    expect(screen.getByText("First").tagName).toBe("STRONG");
    rerender(page("three", "**Third**"));
    expect(screen.getByText("Third").tagName).toBe("STRONG");
    expect(clone).toHaveBeenCalled();
  } finally {
    clone.mockRestore();
  }
});

it("code still being written stays plain until the reply is complete", async () => {
  const { highlight } = await import("./components/highlight");
  await highlight("", "rust");
  const { container } = render(<Markdown live text={"```rust\nfn main() {}\n"} />);
  await act(async () => { await import("./components/highlight"); });
  expect(container.querySelector("pre")?.textContent).toBe("fn main() {}");
  expect(container.querySelector("pre span")).toBeNull();
});
