import type { ChangeSpec } from "@codemirror/state";

import { CHART, chartOf, langOf, readSheet, type Sheet } from "./chart-data";
import { drawChart } from "./chart-draw";
import { escapeText } from "./chart-parts";
import { readDeck, type Slide } from "./deck";

const KEY = "data-from";
/** Names the numbers a drawing was made from, so that an old one is known when the table has changed. */
function key(sheet: Sheet) {
  let hash = 0x811c9dc5;
  for (const letter of JSON.stringify([sheet.kind, sheet.title, sheet.unit, sheet.mark, sheet.cells])) hash = Math.imul(hash ^ letter.charCodeAt(0), 0x01000193);
  return (hash >>> 0).toString(36);
}
const keyed = (svg: string, sheet: Sheet) => svg.replace("<svg ", `<svg ${KEY}="${key(sheet)}" `);

const figures = (slide: Slide) => slide.places.filter(({ from }) => /^<figure\b[^>]*\sdata-chart\b/i.test(slide.source.slice(from, from + 2000)));
const inside = (slide: Slide, { from, to }: { from: number; to: number }, tag: string) =>
  slide.places.find((place) => place.from > from && place.to <= to && new RegExp(`^<${tag}\\b`, "i").test(slide.source.slice(place.from, place.from + 12)));

function attribute(start: string, name: string, value: string) {
  const text = escapeText(value);
  const known = new RegExp(`\\s${name}(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+))?(?=[\\s>/])`, "i");
  if (!value) return start.replace(known, "");
  return known.test(start) ? start.replace(known, () => ` ${name}="${text}"`) : start.replace(/\s*>$/, () => ` ${name}="${text}">`);
}

function rows({ title, cells }: Sheet, indent: string) {
  const line = (cell: string, name: string) => `<${name}>${escapeText(cell)}</${name}>`;
  return [
    ...title ? [`<caption>${escapeText(title)}</caption>`] : [],
    ...cells.map((row, at) => `<tr>${row.map((cell, column) => line(cell.trim(), at === 0 || column === 0 ? "th" : "td")).join("")}</tr>`),
  ].map((text) => `\n${indent}  ${text}`).join("") + `\n${indent}`;
}

/** The slide's source with other numbers in its chart, and with the drawing made from them. */
export function chartWritten(slide: Slide, number: number, before: Sheet, sheet: Sheet, svg: string): string {
  const figure = figures(slide)[number];
  const table = figure && inside(slide, figure, "table");
  if (!table) return slide.source;
  const { source } = slide;
  const old = inside(slide, figure, "svg");
  const start = [["data-chart", sheet.kind], ["data-unit", sheet.unit], ["data-mark", sheet.mark]].reduce((text, [name, value]) => {
    const known = { "data-chart": before.kind, "data-unit": before.unit, "data-mark": before.mark }[name!];
    return known === value ? text : attribute(text, name!, value!);
  }, source.slice(figure.from, figure.inner[0]));
  const indent = /[^\S\n]*$/.exec(source.slice(0, table.from))![0];
  const same = before.title === sheet.title && JSON.stringify(before.cells) === JSON.stringify(sheet.cells);
  const drawing = keyed(svg, sheet);
  const body = source.slice(table.from, table.inner[0]) + (same ? source.slice(...table.inner) : rows(sheet, indent)) + source.slice(table.inner[1], table.to);
  const edits = [
    { from: figure.from, to: figure.inner[0], text: start },
    { from: table.from, to: table.to, text: old || !svg ? body : `${drawing}\n${indent}${body}` },
    ...old ? [{ from: old.from, to: old.to, text: drawing }] : [],
  ];
  return edits.sort((a, b) => b.from - a.from).reduce((text, { from, to, text: next }) => text.slice(0, from) + next + text.slice(to), source);
}

/** New drawings in the file for the charts whose tables have changed since theirs were made. */
export function staleCharts(source: string): ChangeSpec[] {
  if (!source.includes(KEY)) return [];
  return readDeck(source).slides.flatMap((slide) => figures(slide).flatMap((place) => {
    const svg = inside(slide, place, "svg");
    if (!svg) return [];
    const figure = new DOMParser().parseFromString(slide.source.slice(place.from, place.to), "text/html").querySelector(CHART);
    const drawn = figure?.querySelector(`svg[${KEY}]`);
    const sheet = drawn && readSheet(figure!);
    if (!sheet || drawn.getAttribute(KEY) === key(sheet)) return [];
    const [, , width, height] = (drawn.getAttribute("viewBox") ?? "").split(" ").map(Number);
    const lang = /<html[^>]*\slang=["']?([\w-]+)/i.exec(source)?.[1];
    const chart = chartOf(sheet, lang ?? langOf(figure!));
    const insert = chart.series.length ? keyed(drawChart(chart, { width: width || 1104, height: height || 460 }), sheet) : "";
    return [{ from: slide.from + svg.from, to: slide.from + svg.to, insert }];
  }));
}
