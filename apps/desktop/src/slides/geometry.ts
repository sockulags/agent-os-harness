import { HEIGHT, WIDTH } from "./deck";

export interface Box { x: number; y: number; width: number; height: number }
/** A line that something can stand on: where, and from where to where it is seen. */
export interface Line { at: number; from: number; to: number }
export interface Lines { x: Line[]; y: Line[] }
export interface Guide extends Line { axis: "x" | "y" }
/** Which sides are pulled: -1 is left or top, 1 is right or bottom, 0 stays. */
export interface Pull { x: -1 | 0 | 1; y: -1 | 0 | 1 }

const SMALLEST = 12;
/** So much of a thing stays on the slide, so that it can be found again. */
const SEEN = 24;

export const linesOf = ({ x, y, width, height }: Box): Lines => ({
  x: [x, x + width / 2, x + width].map((at) => ({ at, from: y, to: y + height })),
  y: [y, y + height / 2, y + height].map((at) => ({ at, from: x, to: x + width })),
});

/** What to snap to: the slide's middle and edges, its margins and the other things on it. */
export function targets(margins: { left: number; right: number; top: number; bottom: number }, others: Box[]): Lines {
  const across = (at: number): Line => ({ at, from: 0, to: HEIGHT });
  const along = (at: number): Line => ({ at, from: 0, to: WIDTH });
  const lines: Lines = {
    x: [WIDTH / 2, 0, WIDTH, margins.left, WIDTH - margins.right].map(across),
    y: [HEIGHT / 2, 0, HEIGHT, margins.top, HEIGHT - margins.bottom].map(along),
  };
  for (const other of others) {
    const { x, y } = linesOf(other);
    lines.x.push(...x);
    lines.y.push(...y);
  }
  return lines;
}

interface Hit { by: number; to: Line }

function nearest(own: number[], lines: Line[], limit: number): Hit | null {
  let best: Hit | null = null;
  for (const at of own) for (const to of lines) {
    const by = to.at - at;
    if (Math.abs(by) <= limit && (!best || Math.abs(by) < Math.abs(best.by))) best = { by, to };
  }
  return best;
}

const guide = (axis: "x" | "y", { to }: Hit, box: Box): Guide => {
  const [start, end] = axis === "x" ? [box.y, box.y + box.height] : [box.x, box.x + box.width];
  return { axis, at: to.at, from: Math.min(to.from, start), to: Math.max(to.to, end) };
};

export function moved(start: Box, dx: number, dy: number, lines: Lines | null, limit: number): { box: Box; guides: Guide[] } {
  // What stands further out already is not pulled in.
  const held = (from: number, by: number, size: number, whole: number) => Math.max(Math.min(from, SEEN - size), Math.min(Math.max(from, whole - SEEN), from + by));
  const box = { ...start, x: held(start.x, dx, start.width, WIDTH), y: held(start.y, dy, start.height, HEIGHT) };
  if (!lines) return { box, guides: [] };
  const own = linesOf(box);
  // What is only pulled one way does not jump sideways to a line it already stood near.
  const x = dx ? nearest(own.x.map(({ at }) => at), lines.x, limit) : null;
  const y = dy ? nearest(own.y.map(({ at }) => at), lines.y, limit) : null;
  box.x += x?.by ?? 0;
  box.y += y?.by ?? 0;
  return { box, guides: [...x ? [guide("x", x, box)] : [], ...y ? [guide("y", y, box)] : []] };
}

/** Pulls sides of the box. With `ratio` it keeps its shape. */
export function resized(start: Box, pull: Pull, dx: number, dy: number, ratio: boolean, lines: Lines | null, limit: number): { box: Box; guides: Guide[] } {
  let width = start.width + dx * pull.x;
  let height = start.height + dy * pull.y;
  const guides: ((box: Box) => Guide)[] = [];
  const right = start.x + start.width;
  const bottom = start.y + start.height;
  const side = pull.x < 0 ? right - width : start.x + width;
  const end = pull.y < 0 ? bottom - height : start.y + height;
  const x = lines && pull.x ? nearest([side], lines.x, limit) : null;
  const y = lines && pull.y ? nearest([end], lines.y, limit) : null;
  if (ratio && pull.x && pull.y) {
    // The nearest point on the diagonal, so that both hands of the pull count.
    let scale = (width * start.width + height * start.height) / (start.width ** 2 + start.height ** 2);
    const at = pull.x < 0 ? right - start.width * scale : start.x + start.width * scale;
    const on = lines && nearest([at], lines.x, limit);
    if (on) {
      scale += on.by * pull.x / start.width;
      guides.push((box) => guide("x", on, box));
    } else {
      const foot = pull.y < 0 ? bottom - start.height * scale : start.y + start.height * scale;
      const under = lines && nearest([foot], lines.y, limit);
      if (under) {
        scale += under.by * pull.y / start.height;
        guides.push((box) => guide("y", under, box));
      }
    }
    scale = Math.max(scale, SMALLEST / start.width, SMALLEST / start.height);
    width = start.width * scale;
    height = start.height * scale;
  } else {
    if (x) { width += x.by * pull.x; guides.push((box) => guide("x", x, box)); }
    if (y) { height += y.by * pull.y; guides.push((box) => guide("y", y, box)); }
    if (pull.x) width = Math.max(SMALLEST, width);
    if (pull.y) height = Math.max(SMALLEST, height);
  }
  const box = { x: pull.x < 0 ? right - width : start.x, y: pull.y < 0 ? bottom - height : start.y, width, height };
  return { box, guides: guides.map((draw) => draw(box)) };
}

const GAP = 24;
const STEP = 16;

/** Where a new picture fits without covering anything, as large as there is room for. */
export function freePlace(size: { width: number; height: number }, margins: { left: number; right: number; top: number; bottom: number }, taken: Box[]): Box {
  const ratio = size.width / size.height;
  const inside = {
    left: Math.max(40, Math.min(200, margins.left)), top: Math.max(40, Math.min(160, margins.top)),
    right: WIDTH - Math.max(40, Math.min(200, margins.right)), bottom: HEIGHT - Math.max(40, Math.min(160, margins.bottom)),
  };
  const most = Math.min(size.width, inside.right - inside.left, (inside.bottom - inside.top) * ratio);
  const free = (box: Box) => taken.every((one) => box.x >= one.x + one.width + GAP || one.x >= box.x + box.width + GAP
    || box.y >= one.y + one.height + GAP || one.y >= box.y + box.height + GAP);
  for (const share of [1, 0.8, 0.65, 0.5, 0.4, 0.3]) {
    const width = most * share;
    const height = width / ratio;
    if (width < 120 && share < 1) break;
    let best: { box: Box; off: number } | null = null;
    for (let x = inside.right - width; x >= inside.left - 0.5; x -= STEP) for (let y = inside.top; y <= inside.bottom - height + 0.5; y += STEP) {
      const box = { x, y, width, height };
      // At the right side, halfway up, is where people put a picture beside words.
      const off = Math.abs(y + height / 2 - HEIGHT / 2) + (inside.right - width - x) / 2;
      if ((!best || off < best.off) && free(box)) best = { box, off };
    }
    if (best) return round(best.box);
  }
  return around(size, { x: WIDTH / 2, y: HEIGHT / 2 });
}

export const round = ({ x, y, width, height }: Box): Box => ({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) });

/** Around a point, whole on the slide. */
export function around(size: { width: number; height: number }, point: { x: number; y: number }): Box {
  const scale = Math.min(1, 480 / size.width, 480 / size.height);
  const width = size.width * scale;
  const height = size.height * scale;
  return round({
    width, height,
    x: Math.max(0, Math.min(WIDTH - width, point.x - width / 2)), y: Math.max(0, Math.min(HEIGHT - height, point.y - height / 2)),
  });
}
