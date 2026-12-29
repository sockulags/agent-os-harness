import { numbers, shortUnit, type Chart } from "./chart-data";
import { cut, escapeText, guess, HUES, round as r, spread, text, ticks, wrap, type Measure } from "./chart-parts";
import { drawPie } from "./chart-pie";

export interface Room { width: number; height: number }
export interface Pen {
  chart: Chart;
  measure: Measure;
  /** The size of the text. */
  size: number;
  format: ReturnType<typeof numbers>;
  /** The class of one series or slice: its colour, or grey when another is marked. */
  tone(index: number, faded: boolean): string;
}
export interface Plot { left: number; top: number; right: number; bottom: number }

const COLORS = ["#2f6fde", "#e8722e", "#14997e", "#b98200", "#8a56c9"];

/**
 * The look stands in the drawing, so that a chart also looks right where only the file is opened.
 * It takes its colours from the variables of the deck.
 */
const LOOK = `figure[data-chart]>svg~table{display:none}
.sq{display:block;width:100%;height:auto;max-height:100%;overflow:visible;font-family:inherit;fill:var(--ink,currentColor);font-variant-numeric:tabular-nums}
.sq text{stroke:none;letter-spacing:0;font-weight:400}.sq .b{font-weight:600}.sq .s{fill:var(--soft,var(--ink,currentColor))}
.sq .r{stroke:var(--line,var(--ink,currentColor));stroke-width:1;fill:none}.sq .z{stroke:var(--ink,currentColor);stroke-width:1.5;opacity:.55}
.sq .l{fill:none;stroke-width:3.5;stroke-linecap:round;stroke-linejoin:round}.sq .w{opacity:.14;stroke:none}.sq .f,.sq .f.l{--c:color-mix(in srgb,var(--ink,currentColor) 24%,transparent)}
.sq .m{fill:var(--c)}.sq .l{stroke:var(--c)}.sq .i{fill:#fff;fill:oklch(from var(--c) clamp(0,(.7 - l)*1000,1) 0 0)}.sq .f.i{fill:var(--ink,currentColor)}
${COLORS.map((color, at) => {
  const hue = `var(--series-${at + 1},${color})`;
  return `.sq .c${at + 1}{--c:${hue}}.sq .p${at + 1}{--c:color-mix(in srgb,${hue} 48%,var(--paper,#fff))}.sq .d${at + 1}{--c:color-mix(in srgb,${hue} 52%,var(--ink,#000))}`;
}).join("")}`;
const GROW = `@media (prefers-reduced-motion:no-preference){[data-enter=grow] .sq .m,[data-enter=grow] .sq .w,[data-enter=grow] .sq path.l{animation:sq-grow .7s calc(var(--n,0)*45ms) cubic-bezier(.2,.7,.2,1) backwards}
[data-enter=grow] .sq text.v{animation:sq-show .3s calc(.45s + var(--n,0)*45ms) backwards}}
@keyframes sq-show{from{opacity:0}}@keyframes sq-grow{from{transform:var(--from,none);clip-path:var(--clip,none);opacity:var(--seen,1)}}`;

const rule = (x1: number, y1: number, x2: number, y2: number, look = "r") => `<path class="${look}" d="M${r(x1)} ${r(y1)}L${r(x2)} ${r(y2)}"/>`;

/** A bar with a rounded end where the number is, and a straight foot. */
function block(at: number, wide: number, from: number, to: number, look: string, n: number, lying: boolean, round = 4) {
  const [low, high] = [Math.min(from, to), Math.max(from, to)];
  if (high - low < 0.5) return "";
  const c = Math.min(round, high - low, wide / 2) * Math.sign(to - from);
  const e = Math.abs(c);
  const end = to - c;
  const d = lying
    ? `M${r(from)} ${r(at)}H${r(end)}q${r(c)} 0 ${r(c)} ${r(e)}V${r(at + wide - e)}q0 ${r(e)} ${r(-c)} ${r(e)}H${r(from)}z`
    : `M${r(at)} ${r(from)}V${r(end)}q0 ${r(c)} ${r(e)} ${r(c)}H${r(at + wide - e)}q${r(e)} 0 ${r(e)} ${r(-c)}V${r(from)}z`;
  const move = `--n:${n};--from:scale${lying ? "X" : "Y"}(0);transform-origin:${lying ? `${r(from)}px 0` : `0 ${r(from)}px`}`;
  return `<path class="m ${look}" d="${d}" style="${move}"/>`;
}

function scale(low: number, high: number, from: number, to: number) {
  return (value: number) => from + (value - low) / (high - low || 1) * (to - from);
}

const lastOf = (values: (number | null)[]) => values.map((value) => value !== null).lastIndexOf(true);
const present = (chart: Chart) => chart.series.flatMap(({ values }) => values.filter((value) => value !== null));

/** Names under the drawing, on as many lines as they need. */
function under(pen: Pen, room: number, thin: boolean) {
  const { chart: { categories }, measure } = pen;
  let size = pen.size;
  let lines = categories.map((name) => wrap(name, size, room, 3, measure));
  if (thin) {
    const widest = Math.max(0, ...categories.map((name) => measure(name, size))) + size;
    const step = Math.max(1, Math.ceil(widest / (room + 8)));
    const most = Math.min(widest, 220);
    const every = widest > 220 ? Math.max(1, Math.ceil((most + size) / (room + 8))) : step;
    lines = categories.map((name, at) => (categories.length - 1 - at) % every ? [] : wrap(name, size, Math.max(room, most), 2, measure));
  } else while (size > 15 && lines.some((all) => all.some((line) => line.endsWith("…")))) {
    size -= 1;
    lines = categories.map((name) => wrap(name, size, room, 3, measure));
  }
  const height = Math.max(0, ...lines.map((all) => all.length)) * size * 1.2;
  return { height, draw: (x: (at: number) => number, y: number) => lines.map((all, at) => all.map((line, row) => text(x(at), y + size * (0.6 + row * 1.2), line, "", "middle", size)).join("")).join("") };
}

function columns(pen: Pen, plot: Plot, ends: (values: { at: number; index: number }[], right: number) => string) {
  const { chart, measure, size, format, tone } = pen;
  const { series, categories, mark } = chart;
  const stacked = chart.kind === "stacked" && series.length > 1;
  const count = categories.length;
  const totals = categories.map((_, at) => {
    const values = series.map(({ values }) => values[at] ?? 0);
    return stacked ? [values.reduce((sum, value) => sum + Math.min(0, value), 0), values.reduce((sum, value) => sum + Math.max(0, value), 0)] as const : [Math.min(0, ...values), Math.max(0, ...values)] as const;
  });
  const low = Math.min(0, ...totals.map(([low]) => low));
  const high = Math.max(0, ...totals.map(([, high]) => high));
  const wide = (left: number) => {
    const band = (plot.right - left) / count;
    const each = stacked || series.length === 1 ? Math.min(band * 0.64, stacked ? 120 : 96) : Math.min(band * 0.8 / series.length, 72);
    return { band, each };
  };
  const labels = stacked ? totals.map(([, high]) => format.value(high)) : present(chart).map(format.value);
  const widest = Math.max(0, ...labels.map((label) => measure(label, size, true)));
  const first = wide(plot.left);
  // Two signs in one stack have no one number to stand on it.
  const direct = widest <= (stacked || series.length === 1 ? first.band - 8 : first.each + 1) && !(stacked && low < 0);
  const steps = direct ? [low, high] : ticks(low, high, pen.size === 20 ? 5 : 4);
  const [from, to] = [steps[0]!, steps.at(-1)! || (low < 0 ? 0 : 1)];
  const left = direct ? plot.left : plot.left + Math.max(...steps.map((step) => measure(format.tick(step), size - 2))) + 14;
  const { band, each } = wide(left);
  const names = under(pen, band - 10, false);
  const told = Math.max(...present(chart).map((value) => measure(format.value(value), size - 2, true))) < each - 10;
  const y = scale(from, to, plot.bottom - names.height - 14 - (direct && low < 0 ? size * 1.6 : 0), plot.top + (direct ? size * 1.6 : size * 0.6));
  let out = direct ? "" : steps.map((step) => (step === 0 ? "" : rule(left, y(step), plot.right, y(step))) + text(left - 12, y(step), format.tick(step), "s", "end", size - 2)).join("");
  let tips = "";
  let last: { at: number; index: number }[] = [];
  categories.forEach((name, at) => {
    const middle = left + band * (at + 0.5);
    if (stacked) {
      let [up, down] = [0, 0];
      last = [];
      const top = series.map(({ values }) => (values[at] ?? 0) > 0).lastIndexOf(true);
      const foot = series.map(({ values }) => (values[at] ?? 0) < 0).lastIndexOf(true);
      series.forEach(({ values, name: own }, index) => {
        const value = values[at] ?? 0;
        if (!value) return;
        const start = value > 0 ? up : down;
        if (value > 0) up += value; else down += value;
        const outer = index === top || index === foot;
        const [a, b] = [y(start) - (start ? Math.sign(value) * 2 : 0), y(start + value)];
        const look = tone(index, Boolean(mark) && mark !== own && series.some(({ name }) => name === mark));
        if (Math.abs(b - a) > 0.5) out += block(middle - each / 2, each, a, value > 0 ? Math.min(a, b) : Math.max(a, b), look, at, false, outer ? 4 : 0);
        const label = format.value(value);
        if (Math.abs(b - a) > size * 1.35 && told) tips += text(middle, (a + b) / 2, label, `i b v ${look}`, "middle", size - 2, ` style="--n:${at}"`);
        last.push({ at: (a + b) / 2, index });
      });
      if (direct) tips += text(middle, y(up) - size * 0.75, format.value(up), "b v", "middle", size, ` style="--n:${at}"`);
      return;
    }
    series.forEach(({ values, name: own }, index) => {
      const value = values[at];
      if (value === null || value === undefined) return;
      const x = middle - each * series.length / 2 + each * index;
      const faded = Boolean(mark) && (series.length === 1 ? mark !== name && categories.includes(mark) : mark !== own && series.some(({ name }) => name === mark));
      out += block(x + (series.length > 1 ? 1 : 0), each - (series.length > 1 ? 2 : 0), y(0), y(value), tone(index, faded), at, false);
      if (direct) tips += text(x + each / 2, y(value) + (value < 0 ? 1 : -1) * size * 0.75, format.value(value), series.length === 1 ? "b v" : "v", "middle", size, ` style="--n:${at}"`);
    });
  });
  if (from <= 0 && to >= 0) out += rule(left, y(0), plot.right, y(0), "z");
  return out + tips + names.draw((at) => left + band * (at + 0.5), plot.bottom - names.height) + (stacked ? ends(last, direct ? left + band * (count - 0.5) + each / 2 : plot.right) : "");
}

function bars(pen: Pen, plot: Plot) {
  const { chart, measure, format, tone } = pen;
  const { series, categories, mark } = chart;
  const band = (plot.bottom - plot.top) / categories.length;
  const size = Math.max(13, Math.min(pen.size, Math.floor(band * 0.78)));
  const each = Math.min(band * (series.length === 1 ? 0.62 : 0.8) / series.length, series.length === 1 ? 44 : 36);
  const values = present(chart);
  const [low, high] = [Math.min(0, ...values), Math.max(0, ...values)];
  const most = Math.max(1, Math.min(3, Math.floor(band / (size * 1.2))));
  const longest = Math.min((plot.right - plot.left) * 0.36, Math.max(...categories.map((name) => measure(name, size))) + 2);
  const lines = categories.map((name) => wrap(name, size, longest, most, measure));
  const wide = Math.max(...lines.flat().map((line) => measure(line, size)));
  const inner = plot.left + wide + 18;
  const tip = Math.max(12, Math.min(size, each * 1.05));
  const direct = each >= 13;
  const label = direct ? Math.max(0, ...values.map((value) => measure(format.value(value), tip, true))) + 14 : 0;
  const axis = direct ? 0 : size * 1.6;
  const steps = direct ? [low, high] : ticks(low, high, 5);
  const x = scale(steps[0]!, steps.at(-1)! || (low < 0 ? 0 : 1), inner + (low < 0 ? label : 0), plot.right - (high > 0 ? label : 4) - (direct ? 0 : 20));
  let out = direct ? "" : steps.map((step) => (step === 0 ? "" : rule(x(step), plot.top, x(step), plot.bottom - axis)) + text(x(step), plot.bottom - size * 0.5, format.tick(step), "s", "middle", size)).join("");
  const step = (plot.bottom - axis - plot.top) / categories.length;
  const bar = Math.min(each, step * 0.84 / series.length);
  categories.forEach((name, at) => {
    const middle = plot.top + step * (at + 0.5);
    lines[at]!.forEach((line, row, all) => { out += text(plot.left + wide, middle + (row - (all.length - 1) / 2) * size * 1.15, line, "", "end", size); });
    series.forEach(({ values, name: own }, index) => {
      const value = values[at];
      if (value === null || value === undefined) return;
      const y = middle - bar * series.length / 2 + bar * index;
      const faded = Boolean(mark) && (series.length === 1 ? mark !== name && categories.includes(mark) : mark !== own && series.some(({ name }) => name === mark));
      out += block(y + (series.length > 1 ? 1 : 0), bar - (series.length > 1 ? 2 : 0), x(0), x(value), tone(index, faded), at, true);
      if (direct) out += text(x(value) + (value < 0 ? -9 : 9), y + bar / 2, format.value(value), series.length === 1 ? "b v" : "v", value < 0 ? "end" : "start", tip, ` style="--n:${at}"`);
    });
  });
  return out + rule(x(0), plot.top, x(0), plot.bottom - axis, "z");
}

function lines(pen: Pen, plot: Plot, ends: (values: { at: number; index: number }[], right: number) => string) {
  const { chart, measure, size, format, tone } = pen;
  const { series, categories, mark } = chart;
  const area = chart.kind === "area";
  const values = present(chart);
  let [low, high] = [Math.min(...values), Math.max(...values)];
  // A line may start above zero when all of it lies far from there. Filled areas may not.
  if (area || low < (high - low) * 1.5) low = Math.min(0, low);
  if (area || high < 0 && -high < (high - low) * 1.5) high = Math.max(0, high);
  const steps = ticks(low, high, pen.size === 20 ? 5 : 4);
  const left = plot.left + Math.max(...steps.map((step) => measure(format.tick(step), size - 2))) + 14;
  const count = categories.length;
  const gap = (plot.right - left - 28) / Math.max(1, count - 1);
  const names = under(pen, gap - 12, true);
  const x = (at: number) => count === 1 ? (left + plot.right) / 2 : left + 14 + gap * at;
  const y = scale(steps[0]!, steps.at(-1)!, plot.bottom - names.height - 14, plot.top + size * 0.6);
  let out = steps.map((step) => (step === 0 ? "" : rule(left, y(step), plot.right, y(step))) + text(left - 12, y(step), format.tick(step), "s", "end", size - 2)).join("");
  if (steps.includes(0)) out += rule(left, y(0), plot.right, y(0), "z");
  const last: { at: number; index: number }[] = [];
  let dots = "";
  series.forEach(({ name, values }, index) => {
    const look = tone(index, Boolean(mark) && mark !== name && series.some((one) => one.name === mark));
    const runs: number[][] = [];
    values.forEach((value, at) => {
      if (value === null) return;
      if (at && values[at - 1] !== null) runs.at(-1)!.push(at);
      else runs.push([at]);
    });
    for (const run of runs) {
      const path = run.map((at) => `${r(x(at))} ${r(y(values[at]!))}`).join("L");
      const clip = ` style="--clip:inset(-20px 100% -20px -20px)"`;
      if (area) out += `<path class="w m ${look}" d="M${path}L${r(x(run.at(-1)!))} ${r(y(0))}L${r(x(run[0]!))} ${r(y(0))}z"${clip}/>`;
      if (run.length > 1) out += `<path class="l ${look}" d="M${path}"${clip}/>`;
      else dots += `<circle class="m ${look}" cx="${r(x(run[0]!))}" cy="${r(y(values[run[0]!]!))}" r="5"/>`;
    }
    const end = lastOf(values);
    if (end < 0) return;
    dots += `<circle class="m ${look}" cx="${r(x(end))}" cy="${r(y(values[end]!))}" r="6" style="--seen:0;--n:12"/>`;
    last.push({ at: y(values[end]!), index });
  });
  return out + dots + names.draw(x, plot.bottom - names.height) + ends(last, x(count - 1));
}

/** The chart as an `<svg>`, on one line of its own. */
export function drawChart(chart: Chart, { width, height }: Room, measure: Measure = guess): string {
  const size = width < 420 || height < 240 ? 16 : width < 640 || height < 320 ? 18 : 20;
  const format = numbers(chart);
  const { series, unit, categories } = chart;
  const pie = (chart.kind === "pie" || chart.kind === "donut")
    && series[0]!.values.every((value) => (value ?? 0) >= 0) && series[0]!.values.some(Boolean);
  const pen: Pen = {
    chart, measure, size, format,
    // After five colours they come again, lighter and then darker.
    tone: (index, faded) => faded ? "f" : `${"cpd"[Math.floor(index / HUES) % 3]}${index % HUES + 1}`,
  };
  const plot: Plot = { left: 0, top: 0, right: width, bottom: height };
  let out = "";
  const heading = [chart.title, shortUnit(unit) ? "" : unit].filter(Boolean);
  if (heading.length) {
    const title = chart.title && cut(chart.title, size, width - (heading[1] ? measure(`  ${heading[1]}`, size) : 0), (words, size) => measure(words, size, true));
    out += title ? text(0, size * 0.6, title, "b", "start", size) : "";
    if (!shortUnit(unit)) out += text(title ? measure(title, size, true) + size * 0.7 : 0, size * 0.6, unit, "s", "start", size);
    plot.top += size * 1.9;
  }
  const named = series.length > 1 && series.some(({ name }) => name);
  const many = series.length > 1;
  /** Names and end numbers beside the last mark, where they need no key. */
  const lined = !pie && (chart.kind === "line" || chart.kind === "area");
  const stacked = chart.kind === "stacked" && many && series.every(({ values }) => values.at(-1)) && height > series.length * size * 1.3 + 90;
  let ends = (_values: { at: number; index: number }[], _right: number) => "";
  if (lined || (stacked && named)) {
    const label = (index: number) => {
      const end = lined ? format.value(series[index]!.values[lastOf(series[index]!.values)]!) : "";
      return { name: many ? cut(series[index]!.name, size, width * 0.24, measure) : "", end };
    };
    const all = series.map((one, index) => one.values.some((value) => value !== null) ? label(index) : { name: "", end: "" });
    const column = Math.max(...all.map(({ name, end }) => measure(name, size) + (name && end ? 8 : 0) + measure(end, size, true)));
    plot.right -= column + 30;
    ends = (values, right) => {
      const placed = spread(values.map(({ at }) => at), size * 1.25, plot.top + size * 0.6, plot.bottom - size * 0.6);
      return values.map(({ at, index }, place) => {
        const { name, end } = all[index]!;
        const y = placed[place]!;
        const start = right + (lined ? 14 : 12);
        const lead = Math.abs(y - at) > size * 0.5 ? rule(right + (lined ? 9 : 4), at, start + 10, y) : "";
        const x = start + (placed.some((one, n) => Math.abs(one - values[n]!.at) > size * 0.5) ? 14 : 0);
        return lead + (name ? text(x, y, name, "v", "start", size) : "") + (end ? text(x + (name ? measure(name, size) + 8 : 0), y, end, "b v", "start", size) : "");
      }).join("");
    };
  } else if (named && !pie) {
    let [x, row] = [0, 0];
    series.forEach(({ name }, index) => {
      const shown = cut(name, size, width * 0.5, measure);
      const wide = measure(shown, size) + 24;
      if (x && x + wide > width) [x, row] = [0, row + 1];
      const y = plot.top + size * (0.6 + row * 1.4);
      out += `<rect class="m ${pen.tone(index, false)}" x="${r(x)}" y="${r(y - 7)}" width="14" height="14" rx="3" style="--seen:1"/>${text(x + 22, y, shown, "", "start", size)}`;
      x += wide + 26;
    });
    plot.top += size * (1.4 * (row + 1) + 0.7);
  }
  if (pie) out += drawPie(pen, plot);
  else if (!categories.length || !present(chart).length) out += "";
  else if (lined) out += lines(pen, plot, ends);
  else if (chart.kind === "bar") out += bars(pen, plot);
  else out += columns(pen, plot, ends);
  const about = escapeText(chart.title || series.map(({ name }) => name).filter(Boolean).join(", ") || "Chart");
  return `<svg class="sq" viewBox="0 0 ${Math.round(width)} ${Math.round(height)}" role="img" aria-label="${about}"><style>${(LOOK + GROW).replace(/\n/g, "")}</style>${out}</svg>`;
}
