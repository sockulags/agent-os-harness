import { Path, type Drawn, type Outline } from "./path";
import { kid, kids, text } from "./xml";

/** `a(name, or)` is an adjustment of the shape as a part of one, or what it is without. */
type Adjust = (name: string, or: number) => number;
type Make = (w: number, h: number, a: Adjust, s: number) => Outline;

const pen = () => new Path();
const drawn = (path: Path, more: Partial<Drawn> = {}): Drawn => ({ d: path.d, filled: true, stroked: true, ...more });
const shape = (path: Path, room?: Outline["room"]): Outline => ({ paths: [drawn(path)], room });
const lines = (path: Path): Outline => ({ paths: [drawn(path, { filled: false })] });
const poly = (points: number[], room?: Outline["room"]) => shape(pen().m(points[0]!, points[1]!).l(...points.slice(2)).z(), room);
const pin = (low: number, value: number, high: number) => Math.max(low, Math.min(value, high));

/** An arrow to the right, turned the other ways with `turned`. */
const arrow: Make = (w, h, a, s) => {
  const [half, head] = [pin(0, a("adj1", 0.5), 1) * h / 2, Math.min(w, a("adj2", 0.5) * s)];
  return poly([0, h / 2 - half, w - head, h / 2 - half, w - head, 0, w, h / 2, w - head, h, w - head, h / 2 + half, 0, h / 2 + half], [0, h / 2 - half, head * half * 2 / h, h / 2 - half]);
};
const doubleArrow: Make = (w, h, a, s) => {
  const [half, head] = [pin(0, a("adj1", 0.5), 1) * h / 2, Math.min(w / 2, a("adj2", 0.5) * s)];
  return poly([0, h / 2, head, 0, head, h / 2 - half, w - head, h / 2 - half, w - head, 0, w, h / 2, w - head, h, w - head, h / 2 + half, head, h / 2 + half, head, h]);
};

type Turn = "left" | "up" | "down";
/** The same shape seen another way. Every number pair of its path is moved, and arcs are not used in these. */
function turned(make: Make, way: Turn): Make {
  return (w, h, a, s) => {
    const across = way !== "left";
    const { paths, room } = make(across ? h : w, across ? w : h, a, s);
    const move = (x: number, y: number) => way === "left" ? [w - x, y] : way === "down" ? [w - y, x] : [y, h - x];
    const [l = 0, t = 0, r = 0, b = 0] = room ?? [];
    return {
      paths: paths.map((one) => ({ ...one, d: one.d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_all, x: string, y: string) => move(Number(x), Number(y)).map((n) => Number(n.toFixed(1))).join(" ")) })),
      room: way === "left" ? [r, t, l, b] : way === "down" ? [b, l, t, r] : [t, r, b, l],
    };
  };
}

function star(points: number, inner: number, wide = 1, tall = 1): Make {
  return (w, h, a) => {
    const k = Math.min(1, a("adj", inner) * 2);
    // Stars with five or six points are drawn a little larger than their circle, so that they fill the box.
    const [kx, ky] = [a("hf", wide), a("vf", tall)];
    const at: number[] = [];
    for (let index = 0; index < points * 2; index++) {
      const angle = Math.PI * (index / points - 0.5);
      const r = index % 2 ? k : 1;
      at.push(w / 2 + Math.cos(angle) * r * w / 2 * kx, h / 2 * ky + Math.sin(angle) * r * h / 2 * ky);
    }
    const free = 0.5 - k * 0.354;
    return poly(at, [w * free, h * free, w * free, h * free]);
  };
}

/** A box where each corner is square, round or cut. Clockwise from the top left. */
function corners(kinds: ("" | "round" | "snip")[], names: string[], or: number[]): Make {
  return (w, h, a, s) => {
    const r = kinds.map((kind, at) => kind ? pin(0, a(names[at]!, or[at]!), 0.5) * s : 0) as [number, number, number, number];
    const path = pen().m(r[0], 0).l(w - r[1], 0);
    if (r[1]) { if (kinds[1] === "round") path.arc(r[1], r[1], 270, 90); else path.l(w, r[1]); }
    path.l(w, h - r[2]);
    if (r[2]) { if (kinds[2] === "round") path.arc(r[2], r[2], 0, 90); else path.l(w - r[2], h); }
    path.l(r[3], h);
    if (r[3]) { if (kinds[3] === "round") path.arc(r[3], r[3], 90, 90); else path.l(0, h - r[3]); }
    path.l(0, r[0]);
    if (r[0]) { if (kinds[0] === "round") path.arc(r[0], r[0], 180, 90); else path.l(r[0], 0); }
    return shape(path.z());
  };
}

/** A speech bubble's tip, between two points of its edge. */
function bubble(round: boolean): Make {
  return (w, h, a, s) => {
    const [x, y] = [w / 2 + w * a("adj1", -0.20833), h / 2 + h * a("adj2", 0.625)];
    const r = round ? pin(0, a("adj3", 0.16667), 0.5) * s : 0;
    const flat = Math.abs(x - w / 2) * h > Math.abs(y - h / 2) * w;
    const [x1, x2] = x < w / 2 ? [w / 6, w * 5 / 12] : [w * 7 / 12, w * 5 / 6];
    const [y1, y2] = y < h / 2 ? [h / 6, h * 5 / 12] : [h * 7 / 12, h * 5 / 6];
    const path = pen().m(r, 0);
    if (!flat && y < 0) path.l(x1, 0, x, y, x2, 0);
    path.l(w - r, 0);
    if (r) path.arc(r, r, 270, 90);
    if (flat && x > w) path.l(w, y1, x, y, w, y2);
    path.l(w, h - r);
    if (r) path.arc(r, r, 0, 90);
    if (!flat && y > h) path.l(x2, h, x, y, x1, h);
    path.l(r, h);
    if (r) path.arc(r, r, 90, 90);
    if (flat && x < 0) path.l(0, y2, x, y, 0, y1);
    path.l(0, r);
    if (r) path.arc(r, r, 180, 90);
    return shape(path.z());
  };
}

const deg = (value: number) => value * 100000 / 60000;
const onEdge = (w: number, h: number, angle: number, r = 1): [number, number] => {
  const turn = angle * Math.PI / 180;
  const at = Math.atan2(w * Math.sin(turn), h * Math.cos(turn));
  return [w / 2 + Math.cos(at) * w / 2 * r, h / 2 + Math.sin(at) * h / 2 * r];
};
const sweep = (from: number, to: number) => ((to - from) % 360 + 360) % 360 || 360;

const bracket = (sides: "l" | "r" | "lr", brace: boolean): Make => (w, h, a, s) => {
  const both = sides === "lr";
  const r = Math.min(a(both ? "adj" : "adj1", both && !brace ? 0.16667 : 0.08333) * s, h / (brace ? 4 : 2));
  const wide = both ? r : brace ? w / 2 : w;
  const middle = brace && !both ? pin(r * 2 / h, a("adj2", 0.5), 1 - r * 2 / h) * h : h / 2;
  const path = pen();
  const room: Outline["room"] = both ? [r * 0.3, 0, r * 0.3, 0] : sides === "l" ? [w * 0.4, 0, 0, 0] : [0, 0, w * 0.4, 0];
  if (sides !== "r") {
    if (brace) path.m(wide * 2, h).arc(wide, r, 90, 90).l(wide, middle + r).arc(wide, r, 0, -90).arc(wide, r, 90, -90).l(wide, r).arc(wide, r, 180, 90);
    else path.m(wide, h).arc(wide, r, 90, 90).l(0, r).arc(wide, r, 180, 90);
  }
  if (sides !== "l") {
    if (brace) path.m(w - wide * 2, 0).arc(wide, r, 270, 90).l(w - wide, middle - r).arc(wide, r, 180, -90).arc(wide, r, 270, -90).l(w - wide, h - r).arc(wide, r, 0, 90);
    else path.m(w - wide, 0).arc(wide, r, 270, 90).l(w, h - r).arc(wide, r, 0, 90);
  }
  // The fill lies between the two sides, and only the sides have a line.
  const whole = `${path.d.replace(/ M/, " L")} Z`;
  return { paths: [{ d: whole, filled: true, stroked: false }, drawn(path, { filled: false })], room };
};

const can: Make = (w, h, a, s) => {
  const r = pin(0, a("adj", 0.25), 0.5) * s / 2;
  const top = pen().m(0, r).arc(w / 2, r, 180, 360);
  return { paths: [
    drawn(pen().m(0, r).arc(w / 2, r, 180, -180).l(w, h - r).arc(w / 2, r, 0, 180).z()),
    drawn(top, { shade: 0.3 }),
  ], room: [0, r * 2, 0, r] };
};

const wedge = (kind: "pie" | "chord"): Make => (w, h, a) => {
  const [from, to] = [deg(a("adj1", kind === "pie" ? 0 : 27)), deg(a("adj2", kind === "pie" ? 162 : 162))];
  const path = pen().m(...onEdge(w, h, from)).arc(w / 2, h / 2, from, sweep(from, to));
  return shape((kind === "pie" ? path.l(w / 2, h / 2) : path).z());
};

const connector = (count: number): Make => (w, h, a) => {
  const [x, y, z] = [a("adj1", 0.5) * w, a("adj2", 0.5) * h, a("adj3", 0.5) * w];
  if (count === 2) return lines(pen().m(0, 0).l(w, 0, w, h));
  if (count === 3) return lines(pen().m(0, 0).l(x, 0, x, h, w, h));
  if (count === 4) return lines(pen().m(0, 0).l(x, 0, x, y, w, y, w, h));
  return lines(pen().m(0, 0).l(x, 0, x, y, z, y, z, h, w, h));
};
const curve = (count: number): Make => (w, h, a) => {
  const x = a("adj1", 0.5) * w;
  if (count === 2) return lines(pen().m(0, 0).c(w / 2, 0, w, h / 2, w, h));
  if (count !== 3) return connector(count)(w, h, a, 0);
  return lines(pen().m(0, 0).c(x / 2, 0, x, h / 4, x, h / 2).c(x, h * 3 / 4, (x + w) / 2, h, w, h));
};

const cloud: Make = (w, h) => {
  const at = (x: number, y: number): [number, number] => [x * w, y * h];
  const puffs: [number, number, number][] = [[0.09, 0.34, 0.11], [0.32, 0.14, 0.14], [0.53, 0.09, 0.12], [0.72, 0.07, 0.11], [0.88, 0.16, 0.11], [0.96, 0.4, 0.13], [0.86, 0.68, 0.14], [0.66, 0.85, 0.13], [0.38, 0.9, 0.16], [0.13, 0.82, 0.13], [0.05, 0.6, 0.11]];
  const path = pen().m(...at(0.09, 0.34));
  puffs.forEach(([x, y], index) => {
    const [nx, ny] = puffs[(index + 1) % puffs.length]!;
    // Each bow stands out from the middle of the cloud.
    const [mx, my] = [(x + nx) / 2 - 0.5, (y + ny) / 2 - 0.5];
    const out = 0.16 / Math.hypot(mx, my);
    path.c(...at(x + mx * out, y + my * out), ...at(nx + mx * out, ny + my * out), ...at(nx, ny));
  });
  return shape(path.z(), [w * 0.12, h * 0.16, w * 0.12, h * 0.16]);
};

const sign = (kind: "+" | "-" | "=" | "x"): Make => (w, h, a, s) => {
  const t = a("adj1", 0.2352) * (kind === "+" || kind === "x" ? s : h) / 2;
  const [x, y] = [w * 0.1325, h * 0.1325];
  if (kind === "-") return poly([x, h / 2 - t, w - x, h / 2 - t, w - x, h / 2 + t, x, h / 2 + t]);
  if (kind === "=") {
    const gap = a("adj2", 0.1176) * h / 2;
    return shape(pen().m(x, h / 2 - gap - t * 2).l(w - x, h / 2 - gap - t * 2, w - x, h / 2 - gap, x, h / 2 - gap).z().m(x, h / 2 + gap).l(w - x, h / 2 + gap, w - x, h / 2 + gap + t * 2, x, h / 2 + gap + t * 2).z());
  }
  const [cx, cy] = [w / 2, h / 2];
  if (kind === "+") return poly([x, cy - t, cx - t, cy - t, cx - t, y, cx + t, y, cx + t, cy - t, w - x, cy - t, w - x, cy + t, cx + t, cy + t, cx + t, h - y, cx - t, h - y, cx - t, cy + t, x, cy + t]);
  // The bars run along the diagonals of the box, and meet at four inner corners.
  const angle = Math.atan2(h, w);
  const [c, d] = [Math.cos(angle), Math.sin(angle)];
  const far = Math.hypot(w, h) * 0.26;
  const [ex, ey, nx, ny] = [c * far, d * far, d * t, c * t];
  return poly([cx, cy - t / c, cx + ex - nx, cy - ey - ny, cx + ex + nx, cy - ey + ny, cx + t / d, cy, cx + ex + nx, cy + ey - ny, cx + ex - nx, cy + ey + ny, cx, cy + t / c,
    cx - ex + nx, cy + ey + ny, cx - ex - nx, cy + ey - ny, cx - t / d, cy, cx - ex - nx, cy - ey + ny, cx - ex + nx, cy - ey - ny]);
};

const diamond: Make = (w, h) => poly([w / 2, 0, w, h / 2, w / 2, h, 0, h / 2], [w / 4, h / 4, w / 4, h / 4]);
const triangle: Make = (w, h, a) => { const x = a("adj", 0.5) * w; return poly([x, 0, w, h, 0, h], [x / 2, h / 2, (w - x) / 2, 0]); };
const slanted = (name: string, or: number): Make => (w, h, a, s) => { const x = Math.min(w, a(name, or) * s); return poly([x, 0, w, 0, w - x, h, 0, h], [x / 2, 0, x / 2, 0]); };
const plaque: Make = (w, h, a, s) => { const r = a("adj", 0.16667) * s; return shape(pen().m(0, r).arc(r, r, 90, -90).l(w - r, 0).arc(r, r, 180, -90).l(w, h - r).arc(r, r, 270, -90).l(r, h).arc(r, r, 0, -90).z()); };
const pages: Make = (w, h) => shape(pen().m(0, 0).l(w, 0, w, h * 0.8).c(w * 0.5, h * 0.8, w * 0.5, h * 1.1, 0, h * 0.93).z(), [0, 0, 0, h * 0.2]);

export const PRESETS: Record<string, Make> = {
  line: (w, h) => lines(pen().m(0, 0).l(w, h)),
  straightConnector1: (w, h) => lines(pen().m(0, 0).l(w, h)),
  bentConnector2: connector(2), bentConnector3: connector(3), bentConnector4: connector(4), bentConnector5: connector(5),
  curvedConnector2: curve(2), curvedConnector3: curve(3), curvedConnector4: curve(4), curvedConnector5: curve(5),
  triangle, flowChartExtract: triangle, diamond, flowChartDecision: diamond,
  rtTriangle: (w, h) => poly([0, 0, w, h, 0, h], [w / 12, h * 7 / 12, w * 5 / 12, h / 12]),
  flowChartMerge: (w, h) => poly([0, 0, w, 0, w / 2, h], [w / 4, 0, w / 4, h / 2]),
  parallelogram: slanted("adj", 0.25), flowChartInputOutput: (w, h) => poly([w / 5, 0, w, 0, w * 4 / 5, h, 0, h], [w / 5, 0, w / 5, 0]),
  trapezoid: (w, h, a, s) => { const x = Math.min(w / 2, a("adj", 0.25) * s); return poly([x, 0, w - x, 0, w, h, 0, h], [x * 2 / 3, h * x / w, x * 2 / 3, 0]); },
  flowChartManualOperation: (w, h) => poly([0, 0, w, 0, w * 4 / 5, h, w / 5, h], [w / 5, 0, w / 5, 0]),
  flowChartManualInput: (w, h) => poly([0, h / 5, w, 0, w, h, 0, h], [0, h / 5, 0, 0]),
  pentagon: (w, h) => regular(w, h, 5), homePlate: (w, h, a, s) => { const x = Math.min(w, a("adj", 0.5) * s); return poly([0, 0, w - x, 0, w, h / 2, w - x, h, 0, h], [0, 0, x / 2, 0]); },
  chevron: (w, h, a, s) => { const x = Math.min(w, a("adj", 0.5) * s); return poly([0, 0, w - x, 0, w, h / 2, w - x, h, 0, h, x, h / 2], [Math.min(x, w - x), 0, Math.min(x, w - x), 0]); },
  hexagon: (w, h, a, s) => { const x = Math.min(w / 2, a("adj", 0.25) * s); return poly([x, 0, w - x, 0, w, h / 2, w - x, h, x, h, 0, h / 2], [x * 0.7, h * 0.12, x * 0.7, h * 0.12]); },
  flowChartPreparation: (w, h) => poly([w / 5, 0, w * 4 / 5, 0, w, h / 2, w * 4 / 5, h, w / 5, h, 0, h / 2], [w / 5, 0, w / 5, 0]),
  heptagon: (w, h) => regular(w, h, 7), decagon: (w, h) => regular(w, h, 10, 0.5), dodecagon: (w, h) => regular(w, h, 12, 0.5),
  octagon: corners(["snip", "snip", "snip", "snip"], ["adj", "adj", "adj", "adj"], [0.29289, 0.29289, 0.29289, 0.29289]),
  plus: (w, h, a, s) => { const x = a("adj", 0.25) * s; return poly([x, 0, w - x, 0, w - x, x, w, x, w, h - x, w - x, h - x, w - x, h, x, h, x, h - x, 0, h - x, 0, x, x, x]); },
  star4: star(4, 0.125), star5: star(5, 0.19098, 1.05146, 1.10557), star6: star(6, 0.28868, 1.1547), star7: star(7, 0.34601, 1.02572, 1.0521), star8: star(8, 0.375), star10: star(10, 0.42533, 1.05146), star12: star(12, 0.375), star16: star(16, 0.375), star24: star(24, 0.375), star32: star(32, 0.375),
  irregularSeal1: star(12, 0.3), irregularSeal2: star(14, 0.32),
  rightArrow: arrow, leftArrow: turned(arrow, "left"), upArrow: turned(arrow, "up"), downArrow: turned(arrow, "down"),
  leftRightArrow: doubleArrow, upDownArrow: turned(doubleArrow, "down"),
  notchedRightArrow: (w, h, a, s) => { const [half, head] = [a("adj1", 0.5) * h / 2, Math.min(w, a("adj2", 0.5) * s)]; return poly([0, h / 2 - half, w - head, h / 2 - half, w - head, 0, w, h / 2, w - head, h, w - head, h / 2 + half, 0, h / 2 + half, head * half * 2 / h, h / 2], [head * half * 2 / h, h / 2 - half, head / 4, h / 2 - half]); },
  bentArrow: (w, h, a, s) => {
    const [t, half, head, bend] = [a("adj1", 0.25) * s, a("adj2", 0.25) * s, a("adj3", 0.25) * s, a("adj4", 0.4375) * s];
    const [top, inner] = [half - t / 2, Math.max(0, bend - t)];
    return shape(pen().m(0, h).l(0, top + bend).arc(bend, bend, 180, 90).l(w - head, top, w - head, 0, w, half, w - head, half * 2, w - head, top + t, t + inner, top + t).arc(inner, inner, 270, -90).l(t, h).z());
  },
  uturnArrow: (w, h, a, s) => {
    const [t, half, head] = [a("adj1", 0.25) * s, a("adj2", 0.25) * s, a("adj3", 0.25) * s];
    const r = Math.min(a("adj4", 0.4375) * s, (w - half) / 2);
    const [tip, inner, right] = [a("adj5", 0.75) * h, Math.max(0, r - t), w - half + t / 2];
    return shape(pen().m(0, h).l(0, r).arc(r, r, 180, 90).l(right - r, 0).arc(r, r, 270, 90).l(right, tip - head, w, tip - head, w - half, tip, w - half * 2, tip - head, right - t, tip - head, right - t, t + inner).arc(inner, inner, 0, -90).l(t + inner, t).arc(inner, inner, 270, -90).l(t, h).z());
  },
  wedgeRectCallout: bubble(false), wedgeRoundRectCallout: bubble(true),
  wedgeEllipseCallout: (w, h, a) => {
    const [x, y] = [w / 2 + w * a("adj1", -0.20833), h / 2 + h * a("adj2", 0.625)];
    const way = Math.atan2(y - h / 2, x - w / 2) * 180 / Math.PI;
    return shape(pen().m(x, y).l(...onEdge(w, h, way + 11)).arc(w / 2, h / 2, way + 11, 338).z(), [w * 0.146, h * 0.146, w * 0.146, h * 0.146]);
  },
  cloud, cloudCallout: (w, h, a) => {
    const [x, y] = [w / 2 + w * a("adj1", -0.20833), h / 2 + h * a("adj2", 0.625)];
    const body = cloud(w, h, a, 0);
    const dot = (part: number, r: number) => drawn(pen().m(w / 2 + (x - w / 2) * part - r, h / 2 + (y - h / 2) * part).arc(r, r, 180, 360).z());
    return { ...body, paths: [...body.paths, dot(0.8, h / 18), dot(1, h / 36)] };
  },
  can, flowChartMagneticDisk: (w, h) => can(w, h, () => h / 3 / Math.min(w, h), Math.min(w, h)),
  cube: (w, h, a, s) => { const d = a("adj", 0.25) * s; return { paths: [
    drawn(pen().m(0, d).l(w - d, d, w - d, h, 0, h).z()), drawn(pen().m(0, d).l(d, 0, w, 0, w - d, d).z(), { shade: 0.2 }), drawn(pen().m(w - d, d).l(w, 0, w, h - d, w - d, h).z(), { shade: -0.2 }),
  ], room: [0, d, d, 0] }; },
  bevel: (w, h, a, s) => { const d = a("adj", 0.125) * s; return { paths: [
    drawn(pen().m(0, 0).l(w, 0, w, h, 0, h).z()), drawn(pen().m(0, 0).l(w, 0, w - d, d, d, d).z(), { shade: 0.2 }), drawn(pen().m(0, h).l(w, h, w - d, h - d, d, h - d).z(), { shade: -0.2 }), drawn(pen().m(w, 0).l(w, h, w - d, h - d, w - d, d).z(), { shade: -0.4 }), drawn(pen().m(0, 0).l(0, h, d, h - d, d, d).z(), { shade: 0.4 }),
  ], room: [d, d, d, d] }; },
  donut: (w, h, a, s) => { const d = a("adj", 0.25) * s; return shape(pen().m(0, h / 2).arc(w / 2, h / 2, 180, 360).z().m(d, h / 2).arc(w / 2 - d, h / 2 - d, 180, -360).z()); },
  noSmoking: (w, h, a, s) => { const d = a("adj", 0.1875) * s; const [x, y] = onEdge(w, h, 45); return { paths: [drawn(pen().m(0, h / 2).arc(w / 2, h / 2, 180, 360).z().m(d, h / 2).arc(w / 2 - d, h / 2 - d, 180, -360).z()), drawn(pen().m(w - x, h - y + d / 1.4).l(w - x + d / 1.4, h - y, x, y - d / 1.4, x - d / 1.4, y).z(), { stroked: false })] }; },
  arc: (w, h, a) => { const [from, to] = [deg(a("adj1", 162)), deg(a("adj2", 0))]; const path = pen().m(...onEdge(w, h, from)).arc(w / 2, h / 2, from, sweep(from, to)); return { paths: [{ d: `${path.d} L${w / 2} ${h / 2} Z`, filled: true, stroked: false }, drawn(path, { filled: false })] }; },
  blockArc: (w, h, a, s) => {
    const [from, to, d] = [deg(a("adj1", 108)), deg(a("adj2", 0)), a("adj3", 0.25) * s];
    const turn = sweep(from, to);
    const [iw, ih] = [w / 2 - d, h / 2 - d];
    const [x, y] = onEdge(iw * 2, ih * 2, to);
    return shape(pen().m(...onEdge(w, h, from)).arc(w / 2, h / 2, from, turn).l(x + d, y + d).arc(iw, ih, to, -turn).z());
  },
  pie: wedge("pie"), chord: wedge("chord"),
  teardrop: (w, h, a) => { const k = a("adj", 1); return shape(pen().m(0, h / 2).arc(w / 2, h / 2, 180, 90).q(w / 2 + w / 4 * k, 0, w / 2 + w / 2 * k, h / 2 - h / 2 * k).q(w, h / 2 - h / 4 * k, w, h / 2).arc(w / 2, h / 2, 0, 180).z(), [w * 0.146, h * 0.146, w * 0.146, h * 0.146]); },
  heart: (w, h) => shape(pen().m(w / 2, h / 4).c(w * 0.71, -h / 3, w * 1.51, h / 4, w / 2, h).c(-w * 0.51, h / 4, w * 0.29, -h / 3, w / 2, h / 4).z(), [w * 0.17, h * 0.25, w * 0.17, h * 0.33]),
  moon: (w, h, a) => { const k = a("adj", 0.5) * w; return shape(pen().m(w, h).arc(w, h / 2, 90, 180).c(k * 0.9 + w * 0.1, h * 0.22, k * 0.9 + w * 0.1, h * 0.78, w, h).z()); },
  sun: (w, h, a) => {
    const r = 0.5 - pin(0.125, a("adj", 0.25), 0.46875);
    const paths = [drawn(pen().m(w / 2 - w * r, h / 2).arc(w * r, h * r, 180, 360).z())];
    for (let way = 0; way < 360; way += 45) {
      const at = (turn: number, far: number): [number, number] => [w / 2 + Math.cos(turn * Math.PI / 180) * w / 2 * far, h / 2 + Math.sin(turn * Math.PI / 180) * h / 2 * far];
      paths.push(drawn(pen().m(...at(way, 1)).l(...at(way + 13, r * 2 + 0.15), ...at(way - 13, r * 2 + 0.15)).z()));
    }
    return { paths, room: [w * 0.32, h * 0.32, w * 0.32, h * 0.32] };
  },
  lightningBolt: (w, h) => poly([8472, 0, 12860, 6080, 11050, 6797, 16577, 12007, 14767, 12877, 21600, 21600, 10012, 14915, 12222, 13987, 5022, 9705, 7602, 8382, 0, 3890].map((one, at) => one / 21600 * (at % 2 ? h : w))),
  foldedCorner: (w, h, a, s) => { const d = a("adj", 0.16667) * s; return { paths: [drawn(pen().m(0, 0).l(w, 0, w, h - d, w - d, h, 0, h).z()), drawn(pen().m(w - d, h).l(w - d * 0.8, h - d * 0.8, w, h - d).z(), { shade: -0.2 })], room: [0, 0, 0, d] }; },
  frame: (w, h, a, s) => { const d = a("adj1", 0.125) * s; return shape(pen().m(0, 0).l(w, 0, w, h, 0, h).z().m(d, d).l(d, h - d, w - d, h - d, w - d, d).z(), [d, d, d, d]); },
  halfFrame: (w, h, a, s) => { const [x, y] = [a("adj2", 0.33333) * s, a("adj1", 0.33333) * s]; return poly([0, 0, w, 0, w - y * w / h, y, x, y, x, h - x * h / w, 0, h]); },
  corner: (w, h, a, s) => { const [x, y] = [a("adj2", 0.5) * s, a("adj1", 0.5) * s]; return poly([0, 0, x, 0, x, h - y, w, h - y, w, h, 0, h]); },
  diagStripe: (w, h, a) => { const k = a("adj", 0.5); return poly([0, h * k, w * k, 0, w, 0, 0, h]); },
  plaque, snip1Rect: corners(["", "snip", "", ""], ["", "adj", "", ""], [0, 0.16667, 0, 0]), flowChartPunchedCard: corners(["snip", "", "", ""], ["adj", "", "", ""], [0.2, 0, 0, 0]),
  snip2SameRect: corners(["snip", "snip", "snip", "snip"], ["adj1", "adj1", "adj2", "adj2"], [0.16667, 0.16667, 0, 0]),
  snip2DiagRect: corners(["snip", "snip", "snip", "snip"], ["adj1", "adj2", "adj1", "adj2"], [0, 0.16667, 0, 0.16667]),
  snipRoundRect: corners(["round", "snip", "", ""], ["adj1", "adj2", "", ""], [0.16667, 0.16667, 0, 0]),
  leftBracket: bracket("l", false), rightBracket: bracket("r", false), bracketPair: bracket("lr", false),
  leftBrace: bracket("l", true), rightBrace: bracket("r", true), bracePair: bracket("lr", true),
  mathPlus: sign("+"), mathMinus: sign("-"), mathMultiply: sign("x"), mathEqual: sign("="),
  flowChartDocument: pages, wave: (w, h, a) => { const y = a("adj1", 0.125) * h; return shape(pen().m(0, y).c(w / 3, -y * 7 / 3, w * 2 / 3, y * 13 / 3, w, y).l(w, h - y).c(w * 2 / 3, h + y * 7 / 3, w / 3, h - y * 13 / 3, 0, h - y).z(), [0, y * 2, 0, y * 2]); },
  flowChartPredefinedProcess: (w, h) => ({ paths: [drawn(pen().m(0, 0).l(w, 0, w, h, 0, h).z()), drawn(pen().m(w / 8, 0).l(w / 8, h).m(w * 7 / 8, 0).l(w * 7 / 8, h), { filled: false })], room: [w / 8, 0, w / 8, 0] }),
  flowChartInternalStorage: (w, h) => ({ paths: [drawn(pen().m(0, 0).l(w, 0, w, h, 0, h).z()), drawn(pen().m(w / 8, 0).l(w / 8, h).m(0, h / 8).l(w, h / 8), { filled: false })], room: [w / 8, h / 8, 0, 0] }),
  flowChartDelay: (w, h) => shape(pen().m(0, 0).l(w / 2, 0).arc(w / 2, h / 2, 270, 180).l(0, h).z()),
  flowChartOnlineStorage: (w, h) => shape(pen().m(w / 6, 0).l(w, 0).arc(w / 6, h / 2, 270, -180).l(w / 6, h).arc(w / 6, h / 2, 90, 180).z(), [w / 6, 0, w / 6, 0]),
  flowChartOffpageConnector: (w, h) => poly([0, 0, w, 0, w, h * 0.8, w / 2, h, 0, h * 0.8], [0, 0, 0, h / 5]),
  flowChartDisplay: (w, h) => shape(pen().m(0, h / 2).l(w / 6, 0, w * 5 / 6, 0).arc(w / 6, h / 2, 270, 180).l(w / 6, h).z(), [w / 6, 0, w / 6, 0]),
  flowChartCollate: (w, h) => poly([0, 0, w, 0, w / 2, h / 2, w, h, 0, h, w / 2, h / 2]), flowChartSort: diamond,
  quadArrow: (w, h, a, s) => { const [t, k, d] = [a("adj1", 0.225) * s / 2, a("adj2", 0.225) * s, a("adj3", 0.225) * s]; const [x, y] = [w / 2, h / 2]; return poly([0, y, d, y - k, d, y - t, x - t, y - t, x - t, d, x - k, d, x, 0, x + k, d, x + t, d, x + t, y - t, w - d, y - t, w - d, y - k, w, y, w - d, y + k, w - d, y + t, x + t, y + t, x + t, h - d, x + k, h - d, x, h, x - k, h - d, x - t, h - d, x - t, y + t, d, y + t, d, y + k]); },
};

/** A regular shape with this many corners that fills its box. */
function regular(w: number, h: number, count: number, turn = 0): Outline {
  const points = Array.from({ length: count }, (_, at) => { const angle = Math.PI * 2 * (at + turn) / count - Math.PI / 2; return [Math.cos(angle), Math.sin(angle)] as const; });
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return poly(points.flatMap(([x, y]) => [(x - x0) / (x1 - x0) * w, (y - y0) / (y1 - y0) * h]), [w * 0.15, h * 0.2, w * 0.15, h * 0.05]);
}

export const BOXES = new Set(["rect", "roundRect", "ellipse", "flowChartProcess", "flowChartAlternateProcess", "flowChartConnector", "flowChartTerminator", "round1Rect", "round2SameRect", "round2DiagRect", "actionButtonBlank"]);
/** How round the corners of a plain box are, or null when CSS cannot say it. */
export function rounding(name: string, w: number, h: number, a: Adjust): string | null {
  const s = Math.min(w, h);
  const px = (part: number) => `${Number((pin(0, part, 0.5) * s).toFixed(1))}px`;
  if (name === "ellipse" || name === "flowChartConnector") return "50%";
  if (name === "roundRect" || name === "flowChartAlternateProcess") return px(a("adj", 0.16667));
  if (name === "flowChartTerminator") return px(0.5);
  if (name === "round1Rect") return `0 ${px(a("adj", 0.16667))} 0 0`;
  if (name === "round2SameRect") return `${px(a("adj1", 0.16667))} ${px(a("adj1", 0.16667))} ${px(a("adj2", 0))} ${px(a("adj2", 0))}`;
  if (name === "round2DiagRect") return `${px(a("adj1", 0.16667))} ${px(a("adj2", 0))} ${px(a("adj1", 0.16667))} ${px(a("adj2", 0))}`;
  return null;
}

/** The settings of a ready-made shape. A sum other than a plain number is not used there. */
export function adjust(geometry: Element | null) {
  const found = new Map(kids(kid(geometry, "avLst"), "gd").map((guide) => [text(guide, "name"), Number(/^val (-?\d+)$/.exec(text(guide, "fmla") ?? "")?.[1])]));
  return (name: string, or: number) => {
    const value = found.get(name) ?? (name === "adj" ? found.get("adj1") : name === "adj1" ? found.get("adj") : undefined);
    return value !== undefined && Number.isFinite(value) ? value / 100000 : or;
  };
}
