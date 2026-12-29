export const KINDS = ["column", "bar", "stacked", "line", "area", "pie", "donut"] as const;
export type ChartKind = typeof KINDS[number];

/** What the figure in the file says: its attributes, and the words in its table, header row first. */
export interface Sheet {
  kind: ChartKind;
  title: string;
  unit: string;
  /** The one row or column to look at. The others step back. */
  mark: string;
  cells: string[][];
}
export interface Chart extends Omit<Sheet, "cells"> {
  categories: string[];
  series: { name: string; values: (number | null)[] }[];
  lang: string;
}

export const CHART = "figure[data-chart]";
const words = (node: Element | null) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();

export const kindOf = (name: string | null): ChartKind => KINDS.find((kind) => kind === name?.trim().toLowerCase()) ?? "column";
const locale = (lang: string) => { try { return Intl.getCanonicalLocales(lang)[0] ?? "en"; } catch { return "en"; } };
export const langOf = (node: Element) => locale(node.closest("[lang]")?.getAttribute("lang") || "en");

const decimals = new Map<string, string>();
function decimalOf(lang: string) {
  const known = decimals.get(lang) ?? new Intl.NumberFormat(lang).formatToParts(1.5).find(({ type }) => type === "decimal")?.value ?? ".";
  decimals.set(lang, known);
  return known;
}

/** A number as people and spreadsheets write it, with or without a unit. Null when it is none. */
export function parseNumber(text: string, lang = "en"): number | null {
  let value = text.replace(/[\s\u00a0\u202f'’]/g, "").replace(/[−–]/g, "-");
  const loss = /^\((.+)\)$/.exec(value);
  if (loss) value = `-${loss[1]!}`;
  const match = /^([^\d.,-]{0,4})(-?)([^\d.,-]{0,4})((?:\d[\d.,]*|[.,]\d+)(?:e[+-]?\d+)?)[^\d]{0,8}$/i.exec(value);
  if (!match) return null;
  let digits = match[4]!.replace(/[.,]$/, "");
  const last = Math.max(digits.lastIndexOf("."), digits.lastIndexOf(","));
  if (last >= 0) {
    const sign = digits[last]!;
    const signs = digits.split(sign).length - 1;
    const other = digits.includes(sign === "." ? "," : ".");
    // "1,234" is a thousand in one language and one and a bit in another.
    const thousands = !other && /^\d{1,3}(?:[.,]\d{3})+$/.test(digits) && !digits.startsWith("0") && (signs > 1 || sign !== decimalOf(lang));
    digits = thousands || (signs > 1 && !other) ? digits.replace(/[.,]/g, "")
      : `${digits.slice(0, last).replace(/[.,]/g, "")}.${digits.slice(last + 1)}`;
  }
  const number = Number(digits);
  return Number.isFinite(number) ? match[2] ? -number : number : null;
}

export function readSheet(figure: Element): Sheet | null {
  const table = figure.querySelector("table");
  if (!table) return null;
  const rows = [...table.querySelectorAll("tr")].map((row) => [...row.children].filter((cell) => /^t[hd]$/i.test(cell.tagName)));
  const cells = rows.map((row) => row.map(words)).filter((row) => row.length > 0);
  const lang = langOf(figure);
  const first = cells[0];
  if (!first || cells.every((row) => row.length < 2)) return null;
  // Without names above the columns, the first row is already numbers.
  if (first.length > 1 && first.slice(1).every((cell) => parseNumber(cell, lang) !== null) && rows[0]!.slice(1).every(({ tagName }) => tagName === "TD")) cells.unshift(first.map(() => ""));
  return {
    kind: kindOf(figure.getAttribute("data-chart")), title: words(table.querySelector("caption")),
    unit: figure.getAttribute("data-unit")?.trim() ?? "", mark: figure.getAttribute("data-mark")?.trim() ?? "", cells: square(cells),
  };
}

export function square(cells: string[][]) {
  const width = Math.max(2, ...cells.map((row) => row.length));
  return cells.map((row) => [...row, ...Array<string>(width - row.length).fill("")]);
}

export function chartOf({ cells, ...rest }: Sheet, lang: string): Chart {
  const [head = [], ...rows] = cells;
  const full = rows.filter((row) => row.some((cell) => cell.trim()));
  return {
    ...rest, lang, categories: full.map((row) => row[0]!.trim()),
    series: head.slice(1).map((name, at) => ({ name: name.trim(), values: full.map((row) => parseNumber(row[at + 1] ?? "", lang)) }))
      .filter(({ name, values }) => name || values.some((value) => value !== null)),
  };
}

/** The numbers of a chart on a slide, drawn or not. */
export function readChart(figure: Element): Chart | null {
  const sheet = readSheet(figure);
  const chart = sheet && chartOf(sheet, langOf(figure));
  return chart?.series.some(({ values }) => values.some((value) => value !== null)) ? chart : null;
}

/** A short unit goes with each number. A longer one is said once, beside the title. */
export const shortUnit = (unit: string) => [...unit].length <= 2;

export function numbers({ series, unit, lang }: Pick<Chart, "series" | "unit" | "lang">) {
  const all = series.flatMap(({ values }) => values.filter((value) => value !== null));
  const most = Math.max(0, ...all.map(Math.abs));
  const places = Math.min(2, Math.max(0, ...all.map((value) => (/\.(\d+)$/.exec(String(Math.abs(value)))?.[1] ?? "").length)));
  const plain = new Intl.NumberFormat(lang, { minimumFractionDigits: most < 1000 ? places : 0, maximumFractionDigits: most < 1000 ? places : 0 });
  const axis = new Intl.NumberFormat(lang, { maximumFractionDigits: 6 });
  const short = new Intl.NumberFormat(lang, { notation: "compact", maximumSignificantDigits: 3 });
  const percent = new Intl.NumberFormat(lang, { style: "percent" }).format(0.1).includes("\u00a0") ? "\u00a0%" : "%";
  const dress = (text: string) => {
    if (!unit || !shortUnit(unit)) return text;
    if (/^[$£¥₹€]$/.test(unit) && lang.startsWith("en")) return text.startsWith("-") ? `-${unit}${text.slice(1)}` : unit + text;
    return text + (unit === "%" ? percent : `\u00a0${unit}`);
  };
  const write = (format: Intl.NumberFormat) => (value: number) => dress((most >= 1e6 && Math.abs(value) >= 1000 ? short : format).format(value).replace("−", "-")).replace("-", "−");
  return { value: write(plain), tick: write(axis), share: (part: number) => `${new Intl.NumberFormat(lang, { maximumFractionDigits: 0 }).format(part * 100)}${percent}` };
}
