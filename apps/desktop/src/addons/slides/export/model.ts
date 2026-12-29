import type { FilmOn } from "./sources";

/** What a slide looks like, measured in the browser. Every length is a CSS pixel, 96 to the inch. */
export interface Color { r: number; g: number; b: number; a: number }
export type Stop = [at: number, color: Color];
export type Fill =
  | { kind: "solid"; color: Color }
  | { kind: "linear"; angle: number; stops: Stop[] }
  | { kind: "radial"; x: number; y: number; stops: Stop[] };
export interface Shadow { x: number; y: number; blur: number; color: Color }
export interface Line { width: number; color: Color; style: string }
export interface Rect { x: number; y: number; w: number; h: number }
/** Top left, top right, bottom right, bottom left. */
export type Radii = [number, number, number, number];
export interface Entrance { order: number; enter: string }

export interface Run {
  text: string;
  font: string;
  size: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  fill: Fill;
  spacing: number;
  caps: "none" | "all" | "small";
  /** Part of the size that the text is raised by, or lowered when negative. */
  raise: number;
  link: string | null;
  mark: Color | null;
  shadow: Shadow | null;
}
export interface Bullet { kind: "none" | "char" | "number"; char: string; start: number; color: Color; font: string | null }
export interface Paragraph {
  /** `null` is a line break. */
  runs: (Run | null)[];
  align: "l" | "ctr" | "r" | "just";
  rtl: boolean;
  /** Where the text starts, from the left edge of the frame, and how far left of that its first line does. */
  margin: number;
  indent: number;
  level: number;
  bullet: Bullet | null;
  /** Parts of the font's own line height. */
  spacing: number;
  before: number;
  step: Entrance | null;
}
export interface Body {
  paragraphs: Paragraph[];
  insets: [left: number, top: number, right: number, bottom: number];
  wrap: boolean;
  /** The width the lines need when no line has to end at the edge, so that the frame may be wider or narrower. */
  needs: number | null;
  anchor: "t" | "ctr" | "b";
}

interface Placed extends Rect {
  rot: number;
  name: string;
  alt: string;
  step: Entrance | null;
  morph: string | null;
  /** The slide's heading, which PowerPoint shows in its outline. */
  title: boolean;
}
export interface Box extends Placed { kind: "box"; fill: Fill | null; line: Line | null; radii: Radii; shadow: Shadow | null; body: Body | null }
export interface Picture extends Placed {
  kind: "picture";
  /** A data URL. PowerPoint reads png, jpeg and gif. */
  data: string;
  svg: string | null;
  /** Parts of the picture that are cut away: left, top, right, bottom. */
  crop: [number, number, number, number];
  radii: Radii;
  opacity: number;
  shadow: Shadow | null;
  /** The picture stands for this film or sound. */
  plays: FilmOn | null;
}
export interface Cell {
  body: Body;
  fill: Fill | null;
  lines: { left: Line | null; top: Line | null; right: Line | null; bottom: Line | null };
  across: number;
  down: number;
  /** Covered by a cell that spans over it. */
  covered: "" | "across" | "down";
}
export interface Table extends Placed { kind: "table"; columns: number[]; rows: { height: number; cells: Cell[] }[] }
export interface Group extends Placed { kind: "group"; items: Item[] }
export type Item = Box | Picture | Table | Group;

export interface SlideModel {
  background: Fill | { kind: "picture"; data: string };
  items: Item[];
  transition: "none" | "fade" | "push" | "morph";
  notes: string[];
}

export const placed = (rect: Rect, name: string): Placed =>
  ({ x: rect.x, y: rect.y, w: rect.w, h: rect.h, rot: 0, name, alt: "", step: null, morph: null, title: false });
export const SQUARE: Radii = [0, 0, 0, 0];

/** Turns and scales what was measured upright, around where the page does it. */
export function transformed<T extends Item>(item: T, { angle, scale, at }: { angle: number; scale: number; at(x: number, y: number): [number, number] }): T {
  const [x, y] = at(item.x + item.w / 2, item.y + item.h / 2);
  const next = scale === 1 ? { ...item } : scaled(item, scale);
  const moved = { x: x - next.w / 2, y: y - next.h / 2 };
  if (next.kind === "group") {
    const from = { x: next.x, y: next.y };
    next.items = next.items.map((child) => transformed(child, { angle: 0, scale: 1, at: (cx, cy) => [cx - from.x + moved.x, cy - from.y + moved.y] }));
  }
  return Object.assign(next, moved, { rot: item.rot + angle });
}

const times = <T extends number[]>(values: T, by: number) => values.map((value) => value * by) as T;

function scaledBody(body: Body, by: number): Body {
  return {
    ...body, insets: times(body.insets, by),
    paragraphs: body.paragraphs.map((paragraph) => ({
      ...paragraph, margin: paragraph.margin * by, indent: paragraph.indent * by, before: paragraph.before * by,
      runs: paragraph.runs.map((run) => run && { ...run, size: run.size * by, spacing: run.spacing * by }),
    })),
  };
}

function scaled<T extends Item>(item: T, by: number): T {
  const next: Item = { ...item, x: item.x * by, y: item.y * by, w: item.w * by, h: item.h * by };
  const shadow = (one: Shadow | null) => one && { ...one, x: one.x * by, y: one.y * by, blur: one.blur * by };
  if (next.kind === "group") next.items = next.items.map((child) => scaled(child, by));
  else if (next.kind === "table") {
    next.columns = times(next.columns, by);
    next.rows = next.rows.map((row) => ({ height: row.height * by, cells: row.cells.map((cell) => ({ ...cell, body: scaledBody(cell.body, by) })) }));
  } else {
    next.radii = times(next.radii, by);
    next.shadow = shadow(next.shadow);
    if (next.kind === "box") {
      next.line = next.line && { ...next.line, width: next.line.width * by };
      next.body = next.body && scaledBody(next.body, by);
    }
  }
  return next as T;
}
