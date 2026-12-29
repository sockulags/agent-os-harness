import { CHART, chartOf, langOf, readChart, type Sheet } from "./chart-data";
import { drawChart, type Room } from "./chart-draw";
import { guess, measureIn } from "./chart-parts";

const HEIGHT = 720;

/** The room the slide leaves for the drawing. Without a page to measure on it is as large as before. */
function roomIn(figure: HTMLElement, old: Element | null): Room {
  const box = old?.getAttribute("viewBox")?.split(/\s+/).map(Number);
  const known = { width: box?.[2] || 1104, height: box?.[3] || 460 };
  if (!figure.clientWidth) return known;
  const view = figure.ownerDocument.defaultView!;
  const style = view.getComputedStyle(figure);
  const px = (value: string) => parseFloat(value) || 0;
  const width = figure.clientWidth - px(style.paddingLeft) - px(style.paddingRight);
  const words = [...figure.querySelectorAll<HTMLElement>("figcaption")].reduce((sum, node) => sum + node.offsetHeight, 0);
  const height = figure.clientHeight - px(style.paddingTop) - px(style.paddingBottom) - words;
  // A figure without a height of its own is as high as its drawing.
  const free = HEIGHT - figure.getBoundingClientRect().top - 56;
  return { width, height: height >= 120 ? height : Math.max(160, Math.min(width * 0.5, free)) };
}

/** Draws the figure from its table, whatever drawing the file holds, and answers with the drawing. `sheet` stands in for a table being edited. */
export function drawFigure(figure: HTMLElement, sheet?: Sheet): string {
  const table = figure.querySelector("table");
  if (!table) return "";
  const old = [...figure.children].filter((node) => node.localName === "svg");
  const chart = sheet ? chartOf(sheet, langOf(figure)) : readChart(figure);
  // A table without numbers is shown as it is.
  if (!chart?.series.length) {
    old.forEach((node) => node.remove());
    return "";
  }
  const display = table.style.display;
  table.style.display = "none";
  old.forEach((node) => node.remove());
  const room = roomIn(figure, old[0] ?? null);
  const seen = figure.clientWidth > 0;
  const family = seen ? figure.ownerDocument.defaultView!.getComputedStyle(figure).fontFamily : "";
  const holder = figure.ownerDocument.createElement("div");
  const svg = drawChart(chart, room, seen ? measureIn(family) : guess);
  holder.innerHTML = svg;
  figure.insertBefore(holder.firstChild!, figure.contains(table) && table.parentElement === figure ? table : figure.firstChild);
  table.style.display = display;
  if (!table.getAttribute("style")) table.removeAttribute("style");
  return svg;
}

export function drawCharts(slide: Element) {
  for (const figure of slide.querySelectorAll<HTMLElement>(CHART)) drawFigure(figure);
}
