import type { Color, Fill, Line, Radii, Rect, Shadow, Stop } from "./model";

/** Reads the values a browser computes for a style. */
let pen: CanvasRenderingContext2D | null | undefined;
const known = new Map<string, Color>();
export const CLEAR: Color = { r: 0, g: 0, b: 0, a: 0 };

export function colorOf(text: string): Color {
  const plain = /^rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/.exec(text.trim());
  if (plain) return { r: Number(plain[1]), g: Number(plain[2]), b: Number(plain[3]), a: plain[4] === undefined ? 1 : Number(plain[4]) / (plain[5] ? 100 : 1) };
  if (!text || text === "none" || text === "transparent") return CLEAR;
  const before = known.get(text);
  if (before) return before;
  pen ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!pen) return CLEAR;
  pen.clearRect(0, 0, 1, 1);
  pen.fillStyle = "rgba(0, 0, 0, 0)";
  pen.fillStyle = text;
  pen.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = pen.getImageData(0, 0, 1, 1).data;
  const color = { r, g, b, a: a / 255 };
  known.set(text, color);
  return color;
}

export const faded = (color: Color, opacity: number): Color => opacity === 1 ? color : { ...color, a: color.a * opacity };

export function fadedFill(fill: Fill, opacity: number): Fill {
  if (opacity === 1) return fill;
  if (fill.kind === "solid") return { kind: "solid", color: faded(fill.color, opacity) };
  return { ...fill, stops: fill.stops.map(([at, color]) => [at, faded(color, opacity)]) };
}

/** Parts between the commas that stand outside brackets. */
export function parts(text: string, at = /,/): string[] {
  const found: string[] = [];
  let depth = 0;
  let part = "";
  for (const char of text) {
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (!depth && at.test(char)) { if (part.trim()) found.push(part.trim()); part = ""; } else part += char;
  }
  return part.trim() ? [...found, part.trim()] : found;
}

/** Turns stops with and without a place into parts of the whole, in order. */
function stopsOf(texts: string[], length: number): Stop[] | null {
  const raw: [number | null, Color][] = [];
  for (const text of texts) {
    const words = parts(text, /\s/);
    const places = words.filter((word) => /^-?[\d.]+(px|%)$/.test(word));
    const color = words.filter((word) => !places.includes(word));
    // A bare place is a hint for the middle color, which has no counterpart.
    if (color.length !== 1) return null;
    for (const place of places.length ? places : [null]) {
      raw.push([place === null ? null : place.endsWith("%") ? parseFloat(place) / 100 : parseFloat(place) / length, colorOf(color[0]!)]);
    }
  }
  if (raw.length < 2) return null;
  raw[0]![0] ??= 0;
  raw.at(-1)![0] ??= 1;
  let last = -Infinity;
  raw.forEach(([at], index) => {
    if (at !== null) { last = Math.max(last, at); raw[index]![0] = last; return; }
    const next = raw.findIndex(([place], other) => other > index && place !== null);
    last += (raw[next]![0]! - last) / (next - index + 1);
    raw[index]![0] = last;
  });
  // PowerPoint takes 0 to 1 only, so what lies outside is cut where it would be.
  const mix = (a: Stop, b: Stop, at: number): Stop => {
    const part = b[0] === a[0] ? 0 : (at - a[0]) / (b[0] - a[0]);
    const between = (from: number, to: number) => from + (to - from) * part;
    return [at, { r: between(a[1].r, b[1].r), g: between(a[1].g, b[1].g), b: between(a[1].b, b[1].b), a: between(a[1].a, b[1].a) }];
  };
  const stops = raw as Stop[];
  const inside = stops.filter(([at]) => at >= 0 && at <= 1);
  const low = stops.filter(([at]) => at < 0).length - 1;
  const high = stops.findIndex(([at]) => at > 1);
  if (low >= 0 && stops[low + 1]) inside.unshift(mix(stops[low]!, stops[low + 1]!, 0));
  if (high > 0) inside.push(mix(stops[high - 1]!, stops[high]!, 1));
  return inside.length > 1 ? inside : null;
}

const SIDES: Record<string, number> = { top: 0, right: 90, bottom: 180, left: 270 };

/** One gradient as PowerPoint can draw it, or null. */
export function gradientOf(text: string, { w, h }: Pick<Rect, "w" | "h">): Fill | null {
  const match = /^(linear|radial)-gradient\((.*)\)$/s.exec(text.trim());
  if (!match) return null;
  const args = parts(match[2]!);
  const first = args[0] ?? "";
  if (/\bin\s/.test(first)) return null;
  if (match[1] === "linear") {
    let angle = 180;
    if (/^-?[\d.]+deg$/.test(first)) angle = parseFloat(first);
    else if (first.startsWith("to ")) {
      const names = first.slice(3).split(/\s+/);
      if (names.length === 1) angle = SIDES[names[0]!] ?? 180;
      else {
        // Toward a corner, the middle line runs through the two others.
        const lean = Math.atan2(h, w) * 180 / Math.PI;
        angle = names.includes("top") ? names.includes("right") ? lean : 360 - lean : names.includes("right") ? 180 - lean : 180 + lean;
      }
    }
    const named = first.startsWith("to ") || /deg$/.test(first);
    const turn = angle * Math.PI / 180;
    const length = Math.abs(w * Math.sin(turn)) + Math.abs(h * Math.cos(turn));
    const stops = stopsOf(args.slice(named ? 1 : 0), length);
    return stops && { kind: "linear", angle: ((angle % 360) + 360) % 360, stops };
  }
  const named = !/^(rgb|color|okl|lab|lch|hsl|#)/.test(first);
  // Only the size that reaches the farthest corner has a counterpart.
  if (named && /closest|farthest-side|\d(px|%)/.test(first.replace(/at .*/, ""))) return null;
  const [, x = "50%", y = "50%"] = /at (\S+) (\S+)/.exec(first) ?? [];
  const part = (value: string, size: number) => value.endsWith("%") ? parseFloat(value) / 100 : parseFloat(value) / size;
  if (/calc\(/.test(first) || /at \S+ \S+ \S/.test(first)) return null;
  const [left, top] = [part(x, w), part(y, h)];
  const stops = stopsOf(args.slice(named ? 1 : 0), Math.hypot(w, h) / 2);
  return stops && Number.isFinite(left) && Number.isFinite(top) ? { kind: "radial", x: left, y: top, stops } : null;
}

export function shadowOf(text: string): Shadow | null {
  if (!text || text === "none") return null;
  // The one that shows most, since a shape has one shadow.
  const all = parts(text).filter((one) => !/\binset\b/.test(one)).map((one) => {
    const color = /^(\S+\(.*?\)|#\w+|[a-z]+)/.exec(one)?.[0] ?? "";
    const [x = 0, y = 0, blur = 0] = [...one.slice(color.length).matchAll(/(-?[\d.]+)px/g)].map(([, value]) => Number(value));
    return { x, y, blur, color: colorOf(color) };
  }).filter(({ x, y, blur, color }) => color.a > 0 && (x || y || blur));
  return all.sort((a, b) => b.color.a * (b.blur + Math.abs(b.y)) - a.color.a * (a.blur + Math.abs(a.y)))[0] ?? null;
}

export function lineOf(style: CSSStyleDeclaration, side: "top" | "right" | "bottom" | "left"): Line | null {
  const width = parseFloat(style.getPropertyValue(`border-${side}-width`)) || 0;
  const kind = style.getPropertyValue(`border-${side}-style`);
  const color = colorOf(style.getPropertyValue(`border-${side}-color`));
  return width && color.a && kind !== "none" && kind !== "hidden" ? { width, color, style: kind } : null;
}

export function radiiOf(style: CSSStyleDeclaration, { w, h }: Pick<Rect, "w" | "h">): Radii {
  const read = (corner: string) => {
    const [across = "0"] = style.getPropertyValue(`border-${corner}-radius`).split(" ");
    const value = parseFloat(across) || 0;
    return across.endsWith("%") ? value / 100 * Math.min(w, h) : value;
  };
  const radii: Radii = [read("top-left"), read("top-right"), read("bottom-right"), read("bottom-left")];
  // Corners that do not fit on a side shrink together.
  const by = Math.min(1, w / (radii[0] + radii[1]), h / (radii[1] + radii[2]), w / (radii[2] + radii[3]), h / (radii[3] + radii[0]));
  return Number.isFinite(by) ? radii.map((radius) => radius * by) as Radii : radii;
}

/** A turn, an even scale and a move, or null when the element is bent in another way. */
export function turnOf(style: Pick<CSSStyleDeclaration, "transform" | "translate" | "rotate" | "scale" | "transformOrigin">, rect: Rect) {
  const { transform, translate, rotate, scale } = style;
  const off = (value: string | undefined) => !value || value === "none";
  if (off(transform) && off(translate) && off(rotate) && off(scale)) return { angle: 0, scale: 1, still: true, at: (x: number, y: number): [number, number] => [x, y] };
  const [ox = rect.w / 2, oy = rect.h / 2] = style.transformOrigin.split(" ").map(parseFloat);
  const matrix = new DOMMatrix();
  if (!off(translate)) {
    const [x = "0", y = "0"] = translate.split(" ");
    const px = (value: string, size: number) => value.endsWith("%") ? parseFloat(value) / 100 * size : parseFloat(value);
    matrix.translateSelf(px(x, rect.w), px(y, rect.h));
  }
  if (!off(rotate)) {
    if (!/^-?[\d.]+deg$/.test(rotate)) return null;
    matrix.rotateSelf(parseFloat(rotate));
  }
  if (!off(scale)) {
    const [x = 1, y = x] = scale.split(" ").map(parseFloat);
    matrix.scaleSelf(x, y);
  }
  if (!off(transform)) matrix.multiplySelf(new DOMMatrix(transform));
  const { a, b, c, d, e, f } = matrix;
  const by = Math.hypot(a, b);
  if (!matrix.is2D || !by || Math.abs(a - d) > 0.001 || Math.abs(b + c) > 0.001) return null;
  const [cx, cy] = [rect.x + ox, rect.y + oy];
  return {
    angle: Math.atan2(b, a) * 180 / Math.PI, scale: Math.abs(by - 1) < 0.0005 ? 1 : by, still: false,
    at: (x: number, y: number): [number, number] => [cx + a * (x - cx) + c * (y - cy) + e, cy + b * (x - cx) + d * (y - cy) + f],
  };
}
