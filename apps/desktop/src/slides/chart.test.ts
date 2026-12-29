import { expect, it } from "vitest";

import { chartOf, parseNumber, readChart, readSheet, type Sheet } from "./chart-data";
import { drawChart } from "./chart-draw";
import { guess, spread, ticks, wrap } from "./chart-parts";
import { pastedCells, withCells } from "./chart-paste";
import { chartWritten, staleCharts } from "./chart-source";
import { drawSlide, readDeck } from "./deck";

const ROOM = { width: 1100, height: 460 };
const FIGURE = `<figure data-chart="column" data-unit="%" class="wide">
    <table class="plain">
      <tr><th></th><th>2025</th></tr>
      <tr><th>Norway &amp; Iceland</th><td>12</td></tr>
      <tr><th>Sweden</th><td>18</td></tr>
    </table>
  </figure>`;
const DECK = `<html lang="en"><body>\n<section>\n  <h2>Orders</h2>\n  ${FIGURE}\n</section>\n</body></html>`;
const sheet = (kind: Sheet["kind"], cells: string[][], more: Partial<Sheet> = {}): Sheet => ({ kind, title: "", unit: "", mark: "", cells, ...more });
const drawn = (one: Sheet, lang = "en") => new DOMParser().parseFromString(drawChart(chartOf(one, lang), ROOM), "text/html").querySelector("svg")!;
const texts = (svg: Element) => [...svg.querySelectorAll("text")].map((node) => node.textContent);

it("reads numbers as people and spreadsheets write them", () => {
  const en = { "1,234": 1234, "1,234.5": 1234.5, "12.5 %": 12.5, "$1.2": 1.2, "−5": -5, "-$3": -3, "(7)": -7, "1 234 567": 1234567, "0,25": 0.25, ".5": 0.5, "": null, abc: null, "12 of 30": null };
  for (const [text, value] of Object.entries(en)) expect(parseNumber(text, "en"), text).toBe(value);
  const sv = { "1,234": 1.234, "1.234": 1234, "1.234,5": 1234.5, "1\u00a0234,5 kr": 1234.5 };
  for (const [text, value] of Object.entries(sv)) expect(parseNumber(text, "sv"), text).toBe(value);
});

it("reads a table with and without names above", () => {
  const figure = (rows: string) => new DOMParser().parseFromString(`<figure data-chart="Line"><table>${rows}</table></figure>`, "text/html").querySelector("figure")!;
  expect(readChart(figure("<tr><td>a</td><td>1</td></tr><tr><td>b</td><td></td></tr>"))).toMatchObject({ kind: "line", categories: ["a", "b"], series: [{ name: "", values: [1, null] }] });
  expect(readChart(figure("<tr><th></th><th>2024</th></tr><tr><th>a</th><td>1</td></tr>"))).toMatchObject({ categories: ["a"], series: [{ name: "2024" }] });
  expect(readChart(figure("<tr><th></th><th>x</th></tr><tr><th>a</th><td>none</td></tr>"))).toBeNull();
});

it("writes the numbers beside the bars and starts them at zero", () => {
  const svg = drawn(sheet("column", [["", "A"], ["Up", "8"], ["Down", "-4.5"]], { unit: "%" }));
  expect(texts(svg)).toEqual(["8.0%", "−4.5%", "Up", "Down"]);
  const feet = [...svg.querySelectorAll("path.m")].map((bar) => /V[\d.]+[^V]*V([\d.]+)z$/.exec(bar.getAttribute("d")!)?.[1]);
  expect(feet[0]).toBe(feet[1]);
  expect(texts(drawn(sheet("column", [["", "A"], ["a", "12400000"]], { unit: "kr" }), "sv"))[0]).toMatch(/^12,4\smn\skr$/);
});

it("names lines at their ends and keeps one key for grouped bars", () => {
  const cells = [["", "Us", "Them"], ["Jan", "1", "4"], ["Feb", "2", "5"]];
  const line = drawn(sheet("line", cells));
  expect(texts(line).filter((text) => text === "Us")).toHaveLength(1);
  expect(line.querySelector("rect")).toBeNull();
  expect(drawn(sheet("bar", cells)).querySelectorAll("rect")).toHaveLength(2);
  expect(drawn(sheet("bar", cells, { mark: "Us" })).querySelectorAll("path.f")).toHaveLength(2);
});

it("draws every kind for the hardest tables without a broken number", () => {
  const many = [["", "A", "B", "C", "D", "E"], ...Array.from({ length: 12 }, (_, at) => [`A rather long name ${at}`, `${at * 7 - 20}`, "0", "", `${at}`, "3"])];
  const cases = [many, [["", "A"], ["x", "0"]], [["", "A"], ["x", "5"]], [["", "A", "B"], ["x", "", "2"], ["y", "1", ""]]];
  for (const kind of ["column", "bar", "stacked", "line", "area", "pie", "donut"] as const) for (const cells of cases) expect(drawChart(chartOf(sheet(kind, cells), "en"), ROOM), kind).not.toMatch(/NaN|Infinity|undefined/);
});

it("puts names in the file's words and not as markup", () => {
  expect(drawn(sheet("bar", [["", "A"], ["<img src=x onerror=alert(1)>", "1"]], { title: "\"><script>" })).querySelector("img, script")).toBeNull();
});

it("finds clean steps, keeps labels apart and wraps names", () => {
  expect(ticks(0, 119, 5)).toEqual([0, 25, 50, 75, 100, 125]);
  expect(ticks(-12, 30, 4)[0]).toBeLessThanOrEqual(-12);
  const placed = spread([100, 102, 104, 300], 20, 0, 310);
  expect(placed[1]! - placed[0]!).toBeCloseTo(20);
  expect(placed[3]).toBe(290 + 10);
  expect(wrap("Customer service and returns", 20, 110, 2, guess)).toHaveLength(2);
});

it("takes cells from a spreadsheet and from CSV", () => {
  expect(pastedCells("just words")).toBeNull();
  expect(pastedCells("1,234")).toBeNull();
  expect(pastedCells("a;1\r\nb;2\r\n")).toEqual([["a", "1"], ["b", "2"]]);
  expect(pastedCells('name,sum\n"Oslo, Norway","1,200"\n"The ""new"" one",3')).toEqual([["name", "sum"], ["Oslo, Norway", "1,200"], ['The "new" one', "3"]]);
  const old = [["", "A"], ["x", "1"], ["y", "2"]];
  expect(withCells(old, [["", "2024", "2025"], ["a", "1", "2"]], 2, 1, "en")).toEqual([["", "2024", "2025"], ["a", "1", "2"]]);
  expect(withCells(old, [["7"], ["8"], ["9"]], 1, 1, "en")).toEqual([["", "A"], ["x", "7"], ["y", "8"], ["", "9"]]);
  expect(withCells(old, [["b", "5"]], 2, 1, "en")).toEqual([["", "A"], ["x", "1"], ["b", "5"]]);
});

it("changes only the chart in the file, and knows an old drawing", () => {
  const { slides } = readDeck(DECK);
  const figure = new DOMParser().parseFromString(DECK, "text/html").querySelector("figure")!;
  const before = readSheet(figure)!;
  const next = { ...before, kind: "bar" as const, cells: before.cells.map((row) => row[0] === "Sweden" ? ["Sweden", "21"] : row) };
  const source = chartWritten(slides[0]!, 0, before, next, drawChart(chartOf(next, "en"), ROOM));
  const written = DECK.replace(slides[0]!.source, () => source);
  expect(source.replace(/<svg[\s\S]*<\/svg>\n {4}/, "")).toBe(slides[0]!.source.replace('"column"', '"bar"').replace("18", "21"));
  expect(staleCharts(written)).toEqual([]);
  const agent = written.replace("<td>21<", "<td>40<");
  const [change] = staleCharts(agent) as { from: number; to: number; insert: string }[];
  expect(agent.slice(change!.from, change!.to)).toMatch(/^<svg[\s\S]*<\/svg>$/);
  expect(change!.insert).toContain(">40%<");
  // The slide never waits for that: it is drawn from the table.
  const node = drawSlide(document.implementation.createHTMLDocument(), readDeck(agent), 0, { picture: async () => "", media: async () => "", plays: false })!;
  expect(node.querySelectorAll("svg")).toHaveLength(1);
  expect(texts(node.querySelector("svg")!)).toContain("40%");
  const again = chartWritten(readDeck(written).slides[0]!, 0, next, { ...next, unit: "" }, "<svg ></svg>");
  expect(again).not.toContain("data-unit");
  expect(again.match(/<svg/g)).toHaveLength(1);
});
