import { shown, type Axis, type Chart, type Plot, type Series, type Words } from "./chartData";
import { node, px, short, type Node } from "./html";

interface Room { x: number; y: number; w: number; h: number }
const wide = (words: string, size: number) => words.length * size * 0.52;

function label(words: string, x: number, y: number, style: Words, anchor: "start" | "middle" | "end" = "start", more: Record<string, string> = {}): Node {
  return node("text", { attrs: { x: short(x), y: short(y), ...anchor === "start" ? {} : { "text-anchor": anchor }, ...more }, style: { "font-size": px(style.size), fill: style.color, ...style.bold ? { "font-weight": "700" } : {}, ...style.font === "inherit" ? {} : { "font-family": style.font } }, kids: [words] });
}
const box = (room: Room, color: string, title = "") => node("rect", { attrs: { x: short(room.x), y: short(room.y), width: short(Math.max(0, room.w)), height: short(Math.max(0, room.h)) }, style: { fill: color }, kids: title ? [node("title", { kids: [title] })] : [] });
const line = (x1: number, y1: number, x2: number, y2: number, color: string, width = 1) => node("line", { attrs: { x1: short(x1), y1: short(y1), x2: short(x2), y2: short(y2) }, style: { stroke: color, "stroke-width": px(width) } });

/** Round numbers from a little below the least to a little above the most. */
export function scale(low: number, high: number, axis: Axis | undefined, room: number, size: number): number[] {
  if (axis?.min == null && low > 0 && (high - low) / high > 0.1667) low = 0;
  if (axis?.max == null && high < 0) high = 0;
  if (low > 0 && axis?.min == null && low === high) low = 0;
  if (low === high) high = low + 1;
  const span = high - low;
  const top = axis?.max ?? (high > 0 ? high + span * 0.05 : high);
  const bottom = axis?.min ?? (low < 0 ? low - span * 0.05 : low);
  let step = axis?.step ?? 0;
  if (!(step > 0) || (top - bottom) / step > 60) {
    const rough = Math.max((top - bottom) / Math.max(2, Math.min(10, Math.floor(room / size))), Number.MIN_VALUE);
    const power = 10 ** Math.floor(Math.log10(rough));
    step = ([1, 2, 5, 10].find((one) => one * power >= rough * 0.999) ?? 10) * power;
  }
  const first = axis?.min ?? Math.floor(bottom / step + 1e-9) * step;
  const last = axis?.max ?? Math.ceil(top / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let at = 0; at <= 60 && first + at * step <= last + step * 1e-6; at++) ticks.push(Number((first + at * step).toPrecision(12)));
  return ticks;
}

const total = (plot: Plot, at: number) => plot.series.reduce((sum, { values }) => sum + Math.abs(values[at] ?? 0), 0) || 1;
function extent(plots: Plot[], count: number): [number, number] {
  let [low, high] = [Infinity, -Infinity];
  for (const plot of plots) {
    if (plot.group === "percent") { low = Math.min(low, plot.series.some(({ values }) => values.some((one) => (one ?? 0) < 0)) ? -1 : 0); high = Math.max(high, 1); continue; }
    for (let at = 0; at < count; at++) {
      const values = plot.series.map((one) => one.values[at]).filter((one): one is number => one != null);
      if (!values.length) continue;
      if (plot.group === "stacked") {
        low = Math.min(low, values.filter((one) => one < 0).reduce((a, b) => a + b, 0));
        high = Math.max(high, values.filter((one) => one > 0).reduce((a, b) => a + b, 0));
      } else { low = Math.min(low, ...values); high = Math.max(high, ...values); }
    }
    // Bars and areas stand on zero.
    if (plot.kind !== "line" && plot.kind !== "scatter") { low = Math.min(low, 0); high = Math.max(high, 0); }
  }
  return Number.isFinite(low) ? [low, high] : [0, 1];
}

function pie(chart: Chart, plot: Plot, room: Room): Node[] {
  const made: Node[] = [];
  const outer = Math.min(room.w, room.h) / 2 * 0.94;
  const [cx, cy] = [room.x + room.w / 2, room.y + room.h / 2];
  const ring = plot.hole ? outer * (1 - plot.hole) / plot.series.length : outer;
  plot.series.slice(0, plot.hole ? undefined : 1).forEach((series, index) => {
    const inner = plot.hole ? outer * plot.hole + ring * index : 0;
    const r = inner + ring;
    const sum = series.values.reduce<number>((all, one) => all + Math.abs(one ?? 0), 0) || 1;
    let angle = plot.turn * Math.PI / 180;
    series.values.forEach((value, at) => {
      if (!value) return;
      const part = Math.abs(value) / sum;
      const end = angle + Math.min(part, 0.9999) * Math.PI * 2;
      const point = (turn: number, far: number) => `${short(cx + Math.sin(turn) * far)} ${short(cy - Math.cos(turn) * far)}`;
      const big = part > 0.5 ? 1 : 0;
      const back = inner ? `L${point(end, inner)} A${short(inner)} ${short(inner)} 0 ${big} 0 ${point(angle, inner)}` : `L${short(cx)} ${short(cy)}`;
      const name = chart.categories[at] ?? "";
      made.push(node("path", {
        attrs: { d: `M${point(angle, r)} A${short(r)} ${short(r)} 0 ${big} 1 ${point(end, r)} ${back} Z` },
        style: { fill: series.each.get(at) ?? series.color, ...series.line ? { stroke: series.line.color, "stroke-width": px(series.line.width) } : {} }, kids: [node("title", { kids: [`${name}: ${shown(value, series.format)}`] })],
      }));
      if (series.labels) {
        const words = labelled(series, value, name, part);
        const out = series.labels.place === "outEnd";
        const far = out ? r + series.labels.words.size : inner ? (inner + r) / 2 : series.labels.place === "inEnd" ? r * 0.82 : r * 0.62;
        const middle = (angle + end) / 2;
        made.push(label(words, cx + Math.sin(middle) * far, cy - Math.cos(middle) * far + series.labels.words.size * 0.35, series.labels.words, "middle"));
      }
      angle += part * Math.PI * 2;
    });
  });
  return made;
}

function labelled({ labels, name, format }: Series, value: number, category: string, part: number) {
  if (!labels) return "";
  return [labels.series ? name : "", labels.category ? category : "", labels.value ? shown(value, labels.format ?? format) : "", labels.percent ? shown(part, labels.value ? "0%" : labels.format && /%/.test(labels.format) ? labels.format : "0%") : ""].filter(Boolean).join(", ");
}

/** The entries of the legend, taken from the room there is. */
function legend(chart: Chart, room: Room): Node[] {
  const { legend } = chart;
  if (!legend) return [];
  const pies = chart.plots[0]!.kind === "pie";
  const first = chart.plots[0]!.series[0];
  const entries = pies && first ? chart.categories.map((name, at) => ({ name, color: first.each.get(at) ?? first.color, thin: false }))
    : chart.plots.flatMap(({ series, kind }) => series.map(({ name, color }) => ({ name, color, thin: kind === "line" })));
  const { size } = legend.words;
  const upwards = chart.plots.some(({ kind, across, group }) => kind === "bar" && (across ? group === "clustered" : group !== "clustered"));
  // Beside the chart the names stand in the order that the bars do.
  if ((legend.side === "r" || legend.side === "l") && upwards) entries.reverse();
  const mark = size * 0.6;
  const made: Node[] = [];
  const put = (entry: typeof entries[number], x: number, y: number) => {
    made.push(entry.thin ? line(x - mark * 0.6, y - size * 0.32, x + mark * 1.1, y - size * 0.32, entry.color, 2.5) : box({ x, y: y - mark - size * 0.05, w: mark, h: mark }, entry.color), label(entry.name, x + mark * 1.7, y, legend.words));
  };
  if (legend.side === "t" || legend.side === "b") {
    const rows: { entry: typeof entries[number]; w: number }[][] = [[]];
    for (const entry of entries) {
      const w = wide(entry.name, size) + mark * 1.7 + size * 1.2;
      const row = rows.at(-1)!;
      if (row.length && row.reduce((sum, one) => sum + one.w, w) > room.w) rows.push([{ entry, w }]);
      else row.push({ entry, w });
    }
    const tall = rows.length * size * 1.5 + size * 0.4;
    rows.forEach((row, at) => {
      let x = room.x + (room.w - row.reduce((sum, { w }) => sum + w, 0)) / 2 + size * 0.6;
      const y = (legend.side === "t" ? room.y : room.y + room.h - tall) + size * (1.2 + at * 1.5);
      for (const { entry, w } of row) { put(entry, x, y); x += w; }
    });
    if (legend.side === "t") room.y += tall;
    room.h -= tall;
  } else {
    const w = Math.min(room.w * 0.4, Math.max(0, ...entries.map(({ name }) => wide(name, size))) + mark * 1.7 + size);
    const x = legend.side === "l" ? room.x + size * 0.5 : room.x + room.w - w + size * 0.5;
    let y = room.y + room.h / 2 - entries.length * size * 1.5 / 2 + size;
    for (const entry of entries) { put(entry, x, y); y += size * 1.5; }
    if (legend.side === "l") room.x += w;
    room.w -= w;
  }
  return made;
}

/** Draws a chart from its numbers, one element for each thing in it. */
export function drawChart(chart: Chart, w: number, h: number, name: string): Node {
  const pad = Math.min(w, h) * 0.02 + 4;
  const room: Room = { x: pad, y: pad, w: w - pad * 2, h: h - pad * 2 };
  const parts: Node[] = [];
  if (chart.back) parts.push(box({ x: 0, y: 0, w, h }, chart.back));
  if (chart.title) {
    const { text, words } = chart.title;
    parts.push(label(text, w / 2, room.y + words.size, words, "middle"));
    room.y += words.size * 1.6;
    room.h -= words.size * 1.6;
  }
  parts.push(...legend(chart, room));
  const main = chart.plots[0]!;
  parts.push(...main.kind === "pie" ? pie(chart, main, room) : grid(chart, room));
  return node("svg", { cls: ["chart"], attrs: { viewBox: `0 0 ${short(w)} ${short(h)}`, role: "img", "aria-label": name || `Chart${chart.title ? `: ${chart.title.text}` : ""}` }, kids: parts });
}

function grid(chart: Chart, room: Room): Node[] {
  const made: Node[] = [];
  const count = chart.categories.length;
  const across = chart.plots.some(({ kind, across }) => kind === "bar" && across);
  const scatter = chart.plots.some(({ kind }) => kind === "scatter");
  const all = chart.plots.flatMap(({ axes }) => axes);
  const names = scatter ? all.find(({ side }) => side === "b" || side === "t") : all.find(({ kind }) => kind === "category");
  const isValue = (axis: Axis) => axis.kind === "value" && axis !== names;
  // A second axis has numbers of its own, on the other side.
  const values = [...new Set(all.filter(isValue))].slice(0, 2);
  const scales = (values.length ? values : [undefined]).map((axis) => {
    const plots = chart.plots.filter((plot) => !axis || plot.axes.includes(axis));
    const percent = plots.some(({ group }) => group === "percent");
    const [low, high] = extent(plots, count);
    const size = axis?.words.size ?? 14;
    // Numbers side by side need more room than numbers above each other.
    const [along, tall] = across ? [room.w * 0.75, Math.max(...[low, high].map((one) => shown(one, axis?.format ?? "General").length)) * size * 0.4 + size * 1.6] : [room.h * 0.75, size * 1.5];
    const ticks = percent && axis?.max == null ? scale(low, 0.95, axis, along, tall) : scale(low, high, axis, along, tall);
    const format = axis?.format ?? (percent ? "0%" : plots[0]?.series[0]?.format ?? "General");
    return { axis, plots, ticks, words: ticks.map((one) => shown(one, format)) };
  });
  const nameSize = names?.words.size ?? 14;
  const [namesShown, longest] = [names?.shown !== false && names?.labels !== false, Math.max(0, ...chart.categories.map((one) => wide(one, nameSize)))];
  const plot = { ...room, y: room.y + nameSize * 0.5, h: room.h - nameSize * 0.5 };
  scales.forEach(({ axis, words }, at) => {
    if (axis && (!axis.shown || !axis.labels)) return;
    const size = axis?.words.size ?? 14;
    if (across) { plot.h -= size * 1.7; plot.w -= size; return; }
    const need = Math.max(...words.map((one) => wide(one, size))) + size * 0.8 + (axis?.title ? size * 1.5 : 0);
    if (at === 0) plot.x += need;
    plot.w -= need;
  });
  let turned = false;
  if (namesShown && !scatter) {
    if (across) { const need = Math.min(room.w * 0.4, longest + nameSize); plot.x += need; plot.w -= need; }
    else { turned = count > 4 && Math.max(...chart.categories.flatMap((one) => one.split(" ")).map((one) => wide(one, nameSize))) > plot.w / count; plot.h -= turned ? Math.min(longest * 0.75, room.h * 0.35) + nameSize : nameSize * (chart.categories.some((one) => broken(one, plot.w / count * 0.96, nameSize).length > 1) ? 2.95 : 1.8); }
  } else if (scatter) plot.h -= nameSize * 1.8;
  if (names?.title && !across) { plot.h -= nameSize * 1.5; made.push(label(names.title, plot.x + plot.w / 2, plot.y + plot.h + nameSize * (turned ? 4 : 3), names.words, "middle")); }

  scales.forEach(({ axis, ticks, words }, at) => {
    const [first, last] = [ticks[0]!, ticks.at(-1)!];
    ticks.forEach((tick, index) => {
      const part = (tick - first) / (last - first || 1);
      const place = axis?.reversed ? 1 - part : part;
      const [x, y] = [plot.x + place * plot.w, plot.y + plot.h - place * plot.h];
      if (at === 0 && axis?.grid) made.push(across ? line(x, plot.y, x, plot.y + plot.h, axis.grid) : line(plot.x, y, plot.x + plot.w, y, axis.grid));
      if (axis && (!axis.shown || !axis.labels)) return;
      const style = axis?.words ?? { size: 14, color: "var(--dark-1)", bold: false, font: "inherit" };
      if (across) made.push(label(words[index]!, x, plot.y + plot.h + style.size * 1.3, style, "middle"));
      else if (at) made.push(label(words[index]!, plot.x + plot.w + style.size * 0.5, y + style.size * 0.35, style));
      else made.push(label(words[index]!, plot.x - style.size * 0.5, y + style.size * 0.35, style, "end"));
    });
    if (axis?.title && !across) { const x = at ? room.x + room.w - axis.words.size * 0.4 : room.x + axis.words.size; const y = plot.y + plot.h / 2; made.push(label(axis.title, x, y, axis.words, "middle", { transform: `rotate(-90 ${short(x)} ${short(y)})` })); }
  });
  const drawn = { chart, room: plot, count, across, reversed: names?.reversed ?? false };
  const xs = chart.plots.flatMap(({ series }) => series.flatMap(({ xs }) => xs)).filter((one): one is number => one !== null);
  const wideTicks = scatter ? scale(Math.min(...xs, 0), Math.max(...xs, 1), names, plot.w, nameSize * 3) : [];
  // Lines lie over bars, in the order that the file has them.
  for (const { plots, ticks, axis } of scales) for (const one of plots) made.push(...series(one, { ...drawn, low: ticks[0]!, high: ticks.at(-1)!, flip: axis?.reversed ?? false, xLow: wideTicks[0] ?? 0, xHigh: wideTicks.at(-1) ?? 1 }));
  const main = scales[0]!;
  const zero = Math.max(0, Math.min(1, (0 - main.ticks[0]!) / (main.ticks.at(-1)! - main.ticks[0]! || 1)));
  if (names?.shown !== false && names?.line) made.push(across ? line(plot.x + zero * plot.w, plot.y, plot.x + zero * plot.w, plot.y + plot.h, names.line) : line(plot.x, plot.y + plot.h * (1 - zero), plot.x + plot.w, plot.y + plot.h * (1 - zero), names.line));
  if (scatter) wideTicks.forEach((tick) => { if (names) made.push(label(shown(tick, names.format ?? "General"), plot.x + (tick - wideTicks[0]!) / (wideTicks.at(-1)! - wideTicks[0]!) * plot.w, plot.y + plot.h + nameSize * 1.4, names.words, "middle")); });
  else if (namesShown && names) {
    const skip = across ? Math.ceil(nameSize * 1.1 / (plot.h / count)) : Math.ceil((turned ? nameSize * 1.1 : Math.min(longest, plot.w / count) + 1) / (plot.w / count + 1));
    chart.categories.forEach((name, at) => {
      if (at % skip) return;
      const slot = (names.reversed ? count - 1 - at : at) + 0.5;
      if (across) made.push(label(name, plot.x - nameSize * 0.5, plot.y + plot.h - slot * plot.h / count + nameSize * 0.35, names.words, "end"));
      else {
        const [x, y] = [plot.x + slot * plot.w / count, plot.y + plot.h + nameSize * 1.4];
        if (turned) made.push(label(name, x + nameSize * 0.3, y - nameSize * 0.4, names.words, "end", { transform: `rotate(-45 ${short(x)} ${short(y - nameSize * 0.4)})` }));
        else made.push(...broken(name, plot.w / count * 0.96, nameSize).map((words, row) => label(words, x, y + row * nameSize * 1.15, names.words, "middle")));
      }
    });
  }
  return made;
}

/** A long name in at most two lines. */
function broken(name: string, room: number, size: number): string[] {
  if (wide(name, size) <= room || !name.includes(" ")) return [name];
  const words = name.split(" ");
  let first = words.shift()!;
  while (words.length > 1 && wide(`${first} ${words[0]}`, size) <= room) first += ` ${words.shift()}`;
  return words.length ? [first, words.join(" ")] : [first];
}

interface Drawn { chart: Chart; room: Room; count: number; across: boolean; reversed: boolean; low: number; high: number; flip: boolean; xLow: number; xHigh: number }

function series(plot: Plot, { chart, room, count, across, reversed, low, high, flip, xLow, xHigh }: Drawn): Node[] {
  const made: Node[] = [];
  const labels: Node[] = [];
  const part = (value: number) => { const at = Math.max(0, Math.min(1, (value - low) / (high - low || 1))); return flip ? 1 - at : at; };
  const up = (value: number) => room.y + room.h * (1 - part(value));
  const slot = (across ? room.h : room.w) / count;
  const along = (at: number) => reversed ? count - 1 - at : at;
  const stacked = plot.group !== "clustered";
  const above = Array.from({ length: count }, () => 0);
  const below = [...above];
  const many = stacked ? 1 : plot.series.length;
  const thick = slot / (many - (many - 1) * plot.overlap + plot.gap);
  plot.series.forEach((one, index) => {
    const { color } = one;
    const points: [number, number, number][] = [];
    const floor: [number, number][] = [];
    for (let at = 0; at < count; at++) {
      const raw = one.values[at];
      if (raw == null) continue;
      const value = plot.group === "percent" ? raw / total(plot, at) : raw;
      const stack = value < 0 ? below : above;
      const from = stacked ? stack[at]! : 0;
      const to = from + value;
      if (stacked) stack[at] = to;
      const name = chart.categories[at] ?? "";
      const note = labelled(one, raw, name, raw / total(plot, at));
      if (plot.kind === "bar") {
        const fill = one.each.get(at) ?? color;
        const side = along(at) * slot + (slot - thick * (many - (many - 1) * plot.overlap)) / 2 + (stacked ? 0 : (across === reversed ? index : index) * thick * (1 - plot.overlap));
        const [a, b] = [part(from), part(to)];
        const bar: Room = across ? { x: room.x + Math.min(a, b) * room.w, y: room.y + room.h - side - thick, w: Math.abs(b - a) * room.w, h: thick } : { x: room.x + side, y: room.y + room.h * (1 - Math.max(a, b)), w: thick, h: Math.abs(b - a) * room.h };
        made.push(box(bar, fill, `${one.name}, ${name}: ${shown(raw, one.format)}`));
        if (note && one.labels) {
          const { size } = one.labels.words;
          const inside = stacked || /^(ctr|inEnd|inBase)$/.test(one.labels.place);
          const middle = one.labels.place !== "inEnd";
          if (across) labels.push(label(note, inside ? middle ? bar.x + bar.w / 2 : bar.x + bar.w - size * 0.4 : bar.x + bar.w + size * 0.4, bar.y + bar.h / 2 + size * 0.35, one.labels.words, inside ? middle ? "middle" : "end" : "start"));
          else labels.push(label(note, bar.x + bar.w / 2, inside ? middle ? bar.y + bar.h / 2 + size * 0.35 : bar.y + size * 1.1 : raw < 0 ? bar.y + bar.h + size : bar.y - size * 0.35, one.labels.words, "middle"));
        }
        continue;
      }
      const x = plot.kind === "scatter" ? room.x + ((one.xs[at] ?? at + 1) - xLow) / (xHigh - xLow || 1) * room.w : room.x + (along(at) + 0.5) * slot;
      points.push([x, up(to), at]);
      floor.push([x, up(from)]);
      if (note && one.labels) labels.push(label(note, x, up(to) - one.labels.words.size * 0.6, one.labels.words, "middle"));
    }
    if (plot.kind === "bar" || !points.length) return;
    const way = one.smooth && points.length > 2 ? smooth(points) : points.map(([x, y], at) => `${at ? "L" : "M"}${short(x)} ${short(y)}`).join(" ");
    const title = [node("title", { kids: [`${one.name}: ${points.map(([, , at]) => `${chart.categories[at]} ${shown(one.values[at]!, one.format)}`).join(", ")}`.slice(0, 1000)] })];
    if (plot.kind === "area") made.push(node("path", { attrs: { d: `${way} ${floor.reverse().map(([x, y]) => `L${short(x)} ${short(y)}`).join(" ")} Z` }, style: { fill: color }, kids: title }));
    else {
      if (plot.kind === "line" || one.line) made.push(node("path", { attrs: { d: way }, style: { fill: "none", stroke: color, "stroke-width": px(one.line?.width ?? 3), "stroke-linejoin": "round", "stroke-linecap": "round" }, kids: title }));
      if (one.marker) for (const [x, y] of points) made.push(node("circle", { attrs: { cx: short(x), cy: short(y), r: "4.5" }, style: { fill: color } }));
    }
  });
  return [...made, ...labels];
}

function smooth(points: [number, number, number][]) {
  let d = `M${short(points[0]![0])} ${short(points[0]![1])}`;
  for (let at = 0; at < points.length - 1; at++) {
    const [a, b, c, e] = [points[Math.max(0, at - 1)]!, points[at]!, points[at + 1]!, points[Math.min(points.length - 1, at + 2)]!];
    d += ` C${short(b[0] + (c[0] - a[0]) / 6)} ${short(b[1] + (c[1] - a[1]) / 6)} ${short(c[0] - (e[0] - b[0]) / 6)} ${short(c[1] - (e[1] - b[1]) / 6)} ${short(c[0])} ${short(c[1])}`;
  }
  return d;
}
