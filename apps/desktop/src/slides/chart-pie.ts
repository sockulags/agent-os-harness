import type { Pen, Plot } from "./chart-draw";
import { round as r, text, wrap } from "./chart-parts";

/** Slices with their names in a list beside them, where small ones find room too. */
export function drawPie({ chart, measure, size: wanted, format, tone }: Pen, plot: Plot): string {
  const values = chart.series[0]!.values;
  const parts = values.flatMap((value, at) => value ? [{ value, name: chart.categories[at]!, at }] : []);
  const sum = parts.reduce((sum, { value }) => sum + value, 0);
  const [width, height] = [plot.right - plot.left, plot.bottom - plot.top];
  const shares = chart.unit !== "%";
  const line = Math.min(wanted * 2.4, height / parts.length);
  const size = Math.max(13, Math.min(wanted, Math.floor(line * 0.8)));
  const share = shares ? measure("100 %", size) + 18 : 0;
  const number = Math.max(...parts.map(({ value }) => measure(format.value(value), size, true)));
  const space = Math.max(32, width * 0.06);
  const longest = Math.max(...parts.map(({ name }) => measure(name, size)));
  // Long names take some of the room, but never most of it.
  const radius = Math.min(height / 2, Math.max(width * 0.18, Math.min(width * 0.27, (width - space - 50 - number - share - longest) / 2)));
  const [x, y] = [plot.left + radius, plot.top + height / 2];
  const hole = chart.kind === "donut" ? radius * 0.62 : 0;
  const faded = (name: string) => Boolean(chart.mark) && chart.mark !== name && chart.categories.includes(chart.mark);
  const point = (angle: number, far: number) => `${r(x + Math.sin(angle) * far)} ${r(y - Math.cos(angle) * far)}`;
  let out = "";
  let turned = 0;
  // The gap is as wide at the rim as at the hole.
  const gap = parts.length > 1 ? 1.5 : 0;
  parts.forEach(({ value, name, at }, n) => {
    const from = turned * Math.PI * 2;
    turned += value / sum;
    const to = turned * Math.PI * 2;
    const look = `m ${tone(at, faded(name))}`;
    const move = ` style="--n:${n};--seen:0"`;
    if (parts.length === 1) {
      out += hole ? `<circle class="l ${tone(at, false)}" cx="${r(x)}" cy="${r(y)}" r="${r((radius + hole) / 2)}" style="stroke-width:${r(radius - hole)}"/>` : `<circle class="${look}" cx="${r(x)}" cy="${r(y)}" r="${r(radius)}"/>`;
      return;
    }
    const [a, b] = [from + gap / radius, Math.max(from + gap / radius + 0.002, to - gap / radius)];
    const large = b - a > Math.PI ? 1 : 0;
    const start = `M${point(a, radius)}A${r(radius)} ${r(radius)} 0 ${large} 1 ${point(b, radius)}`;
    if (hole) {
      const [c, d] = [from + gap / hole, Math.max(from + gap / hole + 0.002, to - gap / hole)];
      out += `<path class="${look}" d="${start}L${point(d, hole)}A${r(hole)} ${r(hole)} 0 ${large} 0 ${point(c, hole)}z"${move}/>`;
    } else {
      const middle = (from + to) / 2;
      const off = Math.min(radius * 0.5, gap / Math.max(0.05, Math.sin(Math.min(Math.PI / 2, (to - from) / 2))));
      out += `<path class="${look}" d="${start}L${point(middle, off)}z"${move}/>`;
    }
  });
  if (hole && shares) out += text(x, y, format.value(sum), "b v", "middle", Math.min(44, Math.floor(hole * 0.45)));
  const left = x + radius + space;
  const name = Math.min(width - left + plot.left - 50 - number - share, longest);
  const top = y - line * parts.length / 2;
  parts.forEach(({ value, name: own, at }, n) => {
    const middle = top + line * (n + 0.5);
    const more = ` style="--n:${n}"`;
    const rows = wrap(own, size, name, line > size * 2.2 ? 2 : 1, measure);
    out += `<rect class="m ${tone(at, faded(own))}" x="${r(left)}" y="${r(middle - 7)}" width="14" height="14" rx="3" style="--n:${n};--seen:0"/>`
      + rows.map((row, place) => text(left + 26, middle + (place - (rows.length - 1) / 2) * size * 1.15, row, "v", "start", size, more)).join("")
      + text(left + 26 + name + 24 + number, middle, format.value(value), "b v", "end", size, more)
      + (shares ? text(left + 26 + name + 24 + number + share, middle, format.share(value / sum), "s v", "end", size, more) : "");
  });
  return out;
}
