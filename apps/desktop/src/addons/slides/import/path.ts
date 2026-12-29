import { short } from "./html";
import { kid, kids, num, text } from "./xml";

export interface Drawn { d: string; filled: boolean; stroked: boolean; /** Lighter or darker than the shape. */ shade?: number }
export interface Outline { paths: Drawn[]; /** The room for text: left, top, right, bottom. */ room?: [number, number, number, number] }

const RAD = Math.PI / 180;

/** Writes a path for SVG the way Office describes one. Angles are in degrees, clockwise. */
export class Path {
  private parts: string[] = [];
  private x = 0;
  private y = 0;
  private go(name: string, ...points: number[]) {
    this.parts.push(name + points.map((one) => short(one)).join(" "));
    [this.x, this.y] = points.slice(-2) as [number, number];
    return this;
  }
  m(x: number, y: number) { return this.go("M", x, y); }
  l(...points: number[]) {
    for (let at = 0; at + 1 < points.length; at += 2) this.go("L", points[at]!, points[at + 1]!);
    return this;
  }
  q(x1: number, y1: number, x: number, y: number) { return this.go("Q", x1, y1, x, y); }
  c(x1: number, y1: number, x2: number, y2: number, x: number, y: number) { return this.go("C", x1, y1, x2, y2, x, y); }
  /** Part of an ellipse that begins at `start` where the pen is, and goes on for `sweep`. */
  arc(rx: number, ry: number, start: number, sweep: number): this {
    if (Math.abs(sweep) >= 360) return this.arc(rx, ry, start, Math.sign(sweep) * 180).arc(rx, ry, start + Math.sign(sweep) * 180, Math.sign(sweep) * 180);
    // Office measures the angle on the box and not on the circle that was pressed into it.
    const real = (angle: number) => Math.atan2(rx * Math.sin(angle * RAD), ry * Math.cos(angle * RAD));
    const [a, b] = [real(start), real(start + sweep)];
    const x = this.x + rx * (Math.cos(b) - Math.cos(a));
    const y = this.y + ry * (Math.sin(b) - Math.sin(a));
    this.parts.push(`A${short(rx)} ${short(ry)} 0 ${Math.abs(sweep) > 180 ? 1 : 0} ${sweep > 0 ? 1 : 0} ${short(x)} ${short(y)}`);
    this.x = x;
    this.y = y;
    return this;
  }
  z() { this.parts.push("Z"); return this; }
  get d() { return this.parts.join(" "); }
}

type Values = Map<string, number>;

/** The sums that Office's shapes are written in, such as `star-slash w 1 2`. */
function guides(list: Element[], values: Values) {
  const at = (name: string | undefined) => value(name, values);
  for (const guide of list.slice(0, 2000)) {
    const [op, ...names] = (text(guide, "fmla") ?? "").trim().split(/\s+/);
    const [x, y, z] = [at(names[0]), at(names[1]), at(names[2])];
    const angle = (one: number) => one / 60000 * RAD;
    const result = op === "val" ? x : op === "*/" ? x * y / (z || 1) : op === "+-" ? x + y - z : op === "+/" ? (x + y) / (z || 1)
      : op === "?:" ? x > 0 ? y : z : op === "abs" ? Math.abs(x) : op === "min" ? Math.min(x, y) : op === "max" ? Math.max(x, y)
      : op === "mod" ? Math.hypot(x, y, z) : op === "pin" ? Math.max(x, Math.min(y, z)) : op === "sqrt" ? Math.sqrt(Math.max(0, x))
      : op === "sin" ? x * Math.sin(angle(y)) : op === "cos" ? x * Math.cos(angle(y)) : op === "tan" ? x * Math.tan(angle(y))
      : op === "at2" ? Math.atan2(y, x) / RAD * 60000 : op === "cat2" ? x * Math.cos(Math.atan2(z, y)) : op === "sat2" ? x * Math.sin(Math.atan2(z, y)) : 0;
    values.set(text(guide, "name") ?? "", Number.isFinite(result) ? result : 0);
  }
}
function value(name: string | null | undefined, values: Values): number {
  if (!name) return 0;
  const known = values.get(name);
  if (known !== undefined) return known;
  const number = Number(name);
  return Number.isFinite(number) ? number : 0;
}

/** A shape that somebody drew: paths in units of their own, scaled to the box. */
export function customPaths(geometry: Element, w: number, h: number, scale: number): Outline {
  const [W, H] = [w / scale, h / scale];
  const s = Math.min(W, H);
  const values: Values = new Map(Object.entries({
    w: W, h: H, l: 0, t: 0, r: W, b: H, hc: W / 2, vc: H / 2, ss: s, ls: Math.max(W, H),
    cd2: 10800000, cd4: 5400000, cd8: 2700000, "3cd4": 16200000, "3cd8": 8100000, "5cd8": 13500000, "7cd8": 18900000,
  }));
  for (const by of [2, 3, 4, 5, 6, 8, 10, 12, 32]) {
    values.set(`wd${by}`, W / by);
    values.set(`hd${by}`, H / by);
    values.set(`ssd${by}`, s / by);
  }
  guides(kids(kid(geometry, "avLst"), "gd"), values);
  guides(kids(kid(geometry, "gdLst"), "gd"), values);
  const at = (node: Element, name: string) => value(text(node, name), values);
  const paths = kids(kid(geometry, "pathLst"), "path").map((path): Drawn => {
    // Without a size of its own the path counts in EMU.
    const kx = num(path, "w") ? w / num(path, "w")! : scale;
    const ky = num(path, "h") ? h / num(path, "h")! : scale;
    const pen = new Path();
    for (const step of kids(path)) {
      const points = kids(step, "pt").flatMap((point) => [at(point, "x") * kx, at(point, "y") * ky]);
      const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = points;
      if (step.localName === "moveTo") pen.m(a, b);
      else if (step.localName === "lnTo") pen.l(a, b);
      else if (step.localName === "quadBezTo") pen.q(a, b, c, d);
      else if (step.localName === "cubicBezTo") pen.c(a, b, c, d, e, f);
      else if (step.localName === "arcTo") pen.arc(at(step, "wR") * kx, at(step, "hR") * ky, at(step, "stAng") / 60000, at(step, "swAng") / 60000);
      else if (step.localName === "close") pen.z();
    }
    return { d: pen.d, filled: text(path, "fill") !== "none", stroked: text(path, "stroke") !== "0" && text(path, "stroke") !== "false", ...shade(text(path, "fill")) };
  });
  const rect = kid(geometry, "rect");
  return { paths, room: rect ? [at(rect, "l") * scale, at(rect, "t") * scale, w - at(rect, "r") * scale, h - at(rect, "b") * scale] : undefined };
}

const shade = (name: string | null) => {
  const by = { lighten: 0.4, lightenLess: 0.2, darken: -0.4, darkenLess: -0.2 }[name ?? ""];
  return by ? { shade: by } : {};
};
