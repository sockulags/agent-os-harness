import { css, readColor, type Color } from "./color";
import { fillNode, readFill, readLine, type Line, type Where } from "./fill";
import { fontCss } from "./font";
import { points, readRun, type Props } from "./style";
import { all, flag, kid, kids, num, text } from "./xml";

export interface Words { size: number; color: string; bold: boolean; font: string }
export interface Series { name: string; values: (number | null)[]; xs: (number | null)[]; color: string; line: Line | null; smooth: boolean; marker: boolean; labels: Labels | null; each: Map<number, string>; format: string }
export interface Labels { value: boolean; percent: boolean; category: boolean; series: boolean; format: string | null; words: Words; place: string }
export interface Plot { kind: "bar" | "line" | "area" | "pie" | "scatter"; across: boolean; group: "clustered" | "stacked" | "percent"; gap: number; overlap: number; hole: number; turn: number; series: Series[]; axes: Axis[] }
export interface Axis { id: string; kind: "category" | "value"; shown: boolean; side: string; min: number | null; max: number | null; step: number | null; format: string | null; grid: string | null; line: string | null; words: Words; title: string; reversed: boolean; labels: boolean }
export interface Chart { title: { text: string; words: Words } | null; legend: { side: string; words: Words } | null; categories: string[]; plots: Plot[]; back: string | null }

const MAX_POINTS = 5000;
const value = (node: Element | null) => text(node, "val");
const on = (node: Element | null) => !!node && flag(node, "val") !== false;

function cached(node: Element | null) {
  const cache = kids(node?.children[0]).find(({ localName }) => /Cache$/.test(localName)) ?? kids(node).find(({ localName }) => /Lit$/.test(localName)) ?? null;
  const level = cache?.localName === "multiLvlStrCache" ? kid(cache, "lvl") : cache;
  const found: string[] = [];
  const listed = kids(level, "pt");
  const count = Math.min(MAX_POINTS, num(kid(cache, "ptCount"), "val") ?? listed.length);
  for (const point of listed) { const at = num(point, "idx") ?? 0; if (at >= 0 && at < count) found[at] = kid(point, "v")?.textContent ?? ""; }
  return { found: Array.from({ length: count }, (_, at) => found[at] ?? null), format: kid(cache, "formatCode")?.textContent ?? "General", numbers: /^num/.test(cache?.localName ?? "") };
}

const DAY = 86_400_000;
/** A number the way the file says it is shown, for the formats that charts mostly use. */
export function shown(number: number, code: string): string {
  const format = code.split(";")[0]!;
  const bare = format.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "");
  if (/[ymd]/i.test(bare) && !/0/.test(bare)) {
    const date = new Date(Date.UTC(1899, 11, 30) + number * DAY);
    if (Number.isNaN(date.getTime())) return String(number);
    const month = (how: "short" | "long") => date.toLocaleDateString("en", { month: how, timeZone: "UTC" });
    const two = (one: number) => String(one).padStart(2, "0");
    return bare.replace(/yyyy|yy|mmmm|mmm|mm|m|dd|d/gi, (part) => ({ yyyy: String(date.getUTCFullYear()), yy: two(date.getUTCFullYear() % 100), mmmm: month("long"), mmm: month("short"), mm: two(date.getUTCMonth() + 1), m: String(date.getUTCMonth() + 1), dd: two(date.getUTCDate()), d: String(date.getUTCDate()) })[part.toLowerCase()]!);
  }
  if (/^general$/i.test(format) || !/[0#]/.test(bare)) return String(Number(number.toPrecision(10))).replace("-", "−");
  const percent = bare.includes("%");
  const thousands = /[0#](,+)(?![0#])/.exec(bare)?.[1]?.length ?? 0;
  const [, digits = ""] = /\.([0#]+)/.exec(bare) ?? [];
  const amount = Math.abs(number) * (percent ? 100 : 1) / 1000 ** thousands;
  const words = amount.toLocaleString("en-US", { minimumFractionDigits: digits.replaceAll("#", "").length, maximumFractionDigits: digits.length, useGrouping: /[#0],[#0]/.test(bare) });
  const around = format.replace(/\[\$([^\]-]*)[^\]]*\]/g, "$1").replace(/\[[^\]]*\]|_.|\*./g, "").replace(/"([^"]*)"|\\(.)/g, "$1$2");
  const [before = "", after = ""] = around.split(/[0#][0#,.]*/);
  return `${number < 0 ? "−" : ""}${before.replace(/[()-]/g, "").trim()}${words}${after.replace(/[()]/g, "").trimEnd()}`;
}

function readWords(node: Element | null, where: Where, under: Words): Words {
  const found = all(node, "defRPr")[0] ?? all(node, "rPr")[0];
  const props: Props = readRun(found ?? null, where);
  return {
    size: props.size ? points(props.size, where) : under.size, color: props.color ?? under.color,
    bold: props.bold ?? under.bold, font: props.font ? fontCss(props.font) : under.font,
  };
}
const written = (node: Element | null) => all(node, "p").map((line) => all(line, "t").map(({ textContent }) => textContent).join("")).join(" ").trim();

function readLabels(node: Element | null, where: Where, under: Words): Labels | null {
  if (!node || on(kid(node, "delete"))) return null;
  const labels = {
    value: on(kid(node, "showVal")), percent: on(kid(node, "showPercent")), category: on(kid(node, "showCatName")), series: on(kid(node, "showSerName")),
    format: text(kid(node, "numFmt"), "sourceLinked") === "1" ? null : text(kid(node, "numFmt"), "formatCode"), words: readWords(kid(node, "txPr"), where, under), place: value(kid(node, "dLblPos")) ?? "",
  };
  return labels.value || labels.percent || labels.category || labels.series ? labels : null;
}

const KINDS: Record<string, Plot["kind"]> = { barChart: "bar", bar3DChart: "bar", lineChart: "line", line3DChart: "line", areaChart: "area", area3DChart: "area", pieChart: "pie", pie3DChart: "pie", doughnutChart: "pie", ofPieChart: "pie", scatterChart: "scatter" };

/** Reads a chart from the numbers that were kept with it. Null when it is of a kind that is not drawn here. */
export function readChart(root: Element, where: Where): Chart | null {
  const chart = kid(root, "chart");
  const area = kid(chart, "plotArea");
  const drawn = kids(area).filter(({ localName }) => /Chart$/.test(localName));
  if (!drawn.length || drawn.some(({ localName }) => !KINDS[localName])) return null;
  const base = readWords(kid(root, "txPr"), where, { size: points(10, where), color: "var(--dark-1)", bold: false, font: "inherit" });
  // Styles 3 to 8, and every eighth after them, are one accent from dark to light. Style 1 is the same in gray.
  const look = ((num(all(root, "style").at(-1), "val") ?? 2) % 100 - 1) % 8;
  const accent = (at: number, count: number): string => {
    const color: Color = look === 0 ? { rgb: [128, 128, 128], alpha: 1 } : readColor(where.theme?.colors[`accent${look === 1 ? at % 6 + 1 : look - 1}`], where) ?? { rgb: [68, 114, 196], alpha: 1 };
    if (look === 1 && at < 6) return `var(--accent-${at + 1})`;
    // After six series the same colors come back darker.
    const move = look === 1 ? -0.4 : count < 2 ? 0 : 1.4 * (at + 1) / (count + 1) - 0.7;
    return css({ alpha: color.alpha, rgb: color.rgb.map((one) => move < 0 ? one * (1 + move) : one + (255 - one) * move) as Color["rgb"] });
  };
  const paint = (own: Element | null) => { const fill = readFill(fillNode(own), where); return !fill ? null : fill.kind === "color" ? css(fill.color) : fill.kind === "gradient" ? css(fill.stops[0]!.color) : "none"; };
  let categories: string[] = [];
  const axes = kids(area).filter(({ localName }) => /Ax$/.test(localName)).map((node): Axis => {
    const scaling = kid(node, "scaling");
    const own = kid(node, "spPr");
    const line = own && kid(own, "ln") ? readLine(kid(own, "ln"), null, where)?.color ?? null : "rgb(128 128 128 / 0.6)";
    const grid = kid(node, "majorGridlines");
    return {
      id: value(kid(node, "axId")) ?? "", kind: node.localName === "valAx" ? "value" : "category", shown: !on(kid(node, "delete")), side: value(kid(node, "axPos")) ?? "l",
      min: num(kid(scaling, "min"), "val"), max: num(kid(scaling, "max"), "val"), step: num(kid(node, "majorUnit"), "val"),
      format: text(kid(node, "numFmt"), "sourceLinked") === "1" ? null : text(kid(node, "numFmt"), "formatCode"),
      grid: grid ? readLine(kid(grid, "spPr", "ln"), null, where)?.color ?? "rgb(128 128 128 / 0.6)" : null, line, words: readWords(kid(node, "txPr"), where, base),
      title: written(kid(node, "title")), reversed: value(kid(scaling, "orientation")) === "maxMin", labels: value(kid(node, "tickLblPos")) !== "none",
    };
  });
  const plots = drawn.map((node): Plot => {
    const kind = KINDS[node.localName]!;
    const labels = kid(node, "dLbls");
    const listed = kids(node, "ser");
    const grouping = value(kid(node, "grouping")) ?? "clustered";
    const ids = kids(node, "axId").map(value);
    return {
      kind, across: value(kid(node, "barDir")) === "bar", group: /percent/.test(grouping) ? "percent" : grouping === "stacked" ? "stacked" : "clustered",
      gap: (num(kid(node, "gapWidth"), "val") ?? 150) / 100, overlap: (num(kid(node, "overlap"), "val") ?? 0) / 100, hole: node.localName === "doughnutChart" ? (num(kid(node, "holeSize"), "val") ?? 50) / 100 : 0,
      turn: num(kid(node, "firstSliceAng"), "val") ?? 0, axes: axes.filter(({ id }) => ids.includes(id)),
      series: listed.map((ser, index): Series => {
        const at = num(kid(ser, "idx"), "val") ?? index;
        const own = kid(ser, "spPr");
        const cat = cached(kid(ser, "cat"));
        if (cat.found.length > categories.length) categories = cat.found.map((one, at) => one === null ? String(at + 1) : cat.numbers && Number.isFinite(Number(one)) ? shown(Number(one), axes.find(({ kind }) => kind === "category")?.format ?? cat.format) : one);
        const numbers = cached(kid(ser, kind === "scatter" ? "yVal" : "val"));
        const read = (list: (string | null)[]) => list.map((one) => one === null || one === "" || !Number.isFinite(Number(one)) ? null : Number(one));
        const line = kid(own, "ln") ? readLine(kid(own, "ln"), null, where) : null;
        const color = (kind === "line" || kind === "scatter" ? line?.color : paint(own)) ?? accent(at, listed.length);
        const each = new Map(kids(ser, "dPt").flatMap((point) => { const color = paint(kid(point, "spPr")); return color ? [[num(kid(point, "idx"), "val") ?? 0, color] as const] : []; }));
        const varied = kind === "pie" || (listed.length === 1 && kind === "bar" && !!kid(node, "varyColors") && on(kid(node, "varyColors")) && !paint(own));
        if (varied) numbers.found.forEach((_one, point) => { if (!each.has(point)) each.set(point, accent(point, numbers.found.length)); });
        const symbol = value(kid(ser, "marker", "symbol"));
        return {
          name: cached(kid(ser, "tx")).found[0] ?? kid(ser, "tx", "v")?.textContent ?? `Series ${index + 1}`, values: read(numbers.found), xs: read(cached(kid(ser, "xVal")).found), color, line,
          smooth: on(kid(ser, "smooth")), marker: kind === "scatter" ? symbol !== "none" : symbol ? symbol !== "none" : on(kid(node, "marker")), each, format: numbers.format,
          labels: readLabels(kid(ser, "dLbls") ?? labels, where, base),
        };
      }),
    };
  });
  const most = Math.max(0, ...plots.flatMap(({ series }) => series.map(({ values }) => values.length)));
  if (!most) return null;
  while (categories.length < most) categories.push(String(categories.length + 1));
  const title = kid(chart, "title");
  const single = plots.length === 1 && plots[0]!.series.length === 1;
  const words = title ? written(kid(title, "tx")) || (single ? plots[0]!.series[0]!.name : "") : !on(kid(chart, "autoTitleDeleted")) && single ? plots[0]!.series[0]!.name : "";
  const big = { ...base, size: base.size * 1.2, bold: true };
  const legend = kid(chart, "legend");
  const back = readFill(fillNode(kid(root, "spPr")), where);
  return {
    title: words ? { text: words, words: readWords(kid(title, "tx", "rich") ?? kid(title, "txPr"), where, big) } : null,
    legend: legend ? { side: value(kid(legend, "legendPos")) ?? "r", words: readWords(kid(legend, "txPr"), where, base) } : null,
    categories, plots, back: back?.kind === "color" ? css(back.color) : null,
  };
}
