import { colorOf, faded, fadedFill, gradientOf, lineOf, parts, radiiOf, shadowOf } from "./css";
import { SQUARE, placed, type Box, type Fill, type Item, type Line, type Picture, type Radii, type Rect } from "./model";
import { clipped, drawn } from "./picture";
import { styleOf } from "./text";

/** What an element with hidden overflow lets through. */
export interface Clip { rect: Rect; radii: Radii }

export const rectOf = (node: Element): Rect => {
  const { left, top, width, height } = node.getBoundingClientRect();
  return { x: left, y: top, w: width, h: height };
};
export const grown = ({ x, y, w, h }: Rect, by: number): Rect => ({ x: x - by, y: y - by, w: w + 2 * by, h: h + 2 * by });

export const shape = (rect: Rect, look: Partial<Pick<Box, "fill" | "line" | "radii" | "shadow">>, name = "Shape"): Box =>
  ({ ...placed(rect, name), kind: "box", fill: null, line: null, radii: SQUARE, shadow: null, body: null, ...look });
export const picture = (rect: Rect, data: string, look: Partial<Pick<Picture, "svg" | "crop" | "radii" | "opacity" | "shadow" | "alt" | "plays">> = {}): Picture =>
  ({ ...placed(rect, "Picture"), kind: "picture", data, svg: null, crop: [0, 0, 0, 0], radii: SQUARE, opacity: 1, shadow: null, plays: null, ...look });

const corners = ({ x, y, w, h }: Rect): [number, number][] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

/** Corners that meet the round corners of what cuts them become round too. */
export function through(rect: Rect, radii: Radii, clip: Clip | null) {
  if (!clip) return { rect, radii, crop: [0, 0, 0, 0] as [number, number, number, number] };
  const cut = clipped(rect, clip.rect);
  const edges = corners(clip.rect);
  const round = corners(cut.rect).map(([x, y], index) => {
    const [cx, cy] = edges[index]!;
    return Math.abs(x - cx) < 1 && Math.abs(y - cy) < 1 ? Math.max(radii[index]!, clip.radii[index]!) : cut.crop.some(Boolean) ? 0 : radii[index]!;
  }) as Radii;
  return { ...cut, radii: round };
}

export function clipOf(node: Element, style: CSSStyleDeclaration, outer: Clip | null): Clip | null {
  if (style.overflowX === "visible" && style.overflowY === "visible") return outer;
  const box = rectOf(node);
  const [left, top, right, bottom] = [style.borderLeftWidth, style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth].map((width) => parseFloat(width) || 0);
  const rect = { x: box.x + left!, y: box.y + top!, w: box.w - left! - right!, h: box.h - top! - bottom! };
  const radii = radiiOf(style, box).map((radius) => Math.max(0, radius - left!)) as Radii;
  const cut = through(rect, radii, outer);
  return { rect: cut.rect, radii: cut.radii };
}

const same = (a: Line | null, b: Line | null) => JSON.stringify(a) === JSON.stringify(b);
const opaque = (fill: Fill) => fill.kind === "solid" ? fill.color.a === 1 : fill.stops.every(([, { a }]) => a === 1);

/** The fills of an element from the lowest up, or null when one has no counterpart. */
export function fillsOf(style: CSSStyleDeclaration, rect: Rect): Fill[] | null {
  const fills: Fill[] = [];
  const color = colorOf(style.backgroundColor);
  if (color.a) fills.push({ kind: "solid", color });
  if (style.backgroundImage !== "none") {
    if (parts(style.backgroundSize).some((size) => size !== "auto" && size !== "100% 100%")) return null;
    for (const layer of parts(style.backgroundImage).reverse()) {
      const fill = gradientOf(layer, rect);
      if (!fill) return null;
      fills.push(fill);
    }
  }
  // What lies under a full fill is not seen.
  return fills.reduce<Fill[]>((seen, fill) => opaque(fill) ? [fill] : [...seen, fill], []);
}

/** The background, border and shadow of an element. */
export async function boxOf(node: HTMLElement, rect: Rect, opacity: number, clip: Clip | null): Promise<Item[]> {
  const style = styleOf(node);
  if (style.visibility === "hidden" || !rect.w || !rect.h) return [];
  const onText = style.backgroundClip === "text" || style.webkitBackgroundClip === "text";
  const fills = onText ? [] : fillsOf(style, rect);
  const sides = (["top", "right", "bottom", "left"] as const).map((side) => lineOf(style, side));
  const even = sides.every((side) => same(side, sides[0]!));
  const radii = radiiOf(style, rect);
  // Rings and inner shadows have no counterpart, and neither has a border on one side that follows a curve.
  const ring = parts(style.boxShadow).some((one) => /\binset\b/.test(one) ? colorOf(/^\S+\(.*?\)/.exec(one)?.[0] ?? "").a > 0 : /(^|\s)0px 0px 0px [1-9]/.test(one));
  if (!fills || (ring && !onText) || (!even && radii.some((radius) => radius > 2))) {
    const area = grown(rect, ring || shadowOf(style.boxShadow) ? 40 : 0);
    const data = await drawn(node, area, rect, true);
    if (data) {
      const cut = through(area, SQUARE, clip);
      return cut.rect.w && cut.rect.h ? [picture(cut.rect, data, { crop: cut.crop, radii: cut.radii, opacity })] : [];
    }
  }
  const cut = through(rect, radii, clip);
  if (!cut.rect.w || !cut.rect.h) return [];
  const items: Item[] = (fills ?? [{ kind: "solid" as const, color: colorOf(style.backgroundColor) }]).map((fill) => shape(cut.rect, { fill: fadedFill(fill, opacity), radii: cut.radii }));
  const line = even ? sides[0]! : null;
  if (line) {
    const half = line.width / 2;
    const inner = grown(cut.rect, -half);
    const look = { line: { ...line, color: faded(line.color, opacity) }, radii: cut.radii.map((radius) => Math.max(0, radius - half)) as Radii };
    const top = items.at(-1);
    // PowerPoint draws half of a border outside its shape.
    if (top?.kind === "box") Object.assign(top, inner, look); else items.push(shape(inner, look));
  }
  const shadow = shadowOf(style.boxShadow);
  if (shadow && items[0]?.kind === "box") items[0].shadow = { ...shadow, color: faded(shadow.color, opacity) };
  if (!even) {
    const { x, y, w, h } = rect;
    const at = (width: number): Rect[] => [{ x, y, w, h: width }, { x: x + w - width, y, w: width, h }, { x, y: y + h - width, w, h: width }, { x, y, w: width, h }];
    sides.forEach((side, index) => {
      if (!side) return;
      const strip = through(at(side.width)[index]!, SQUARE, clip).rect;
      if (!strip.w || !strip.h) return;
      const color = faded(side.color, opacity);
      if (side.style === "solid") return items.push(shape(strip, { fill: { kind: "solid", color } }, "Line"));
      const flat = index % 2 === 0;
      items.push(shape({ x: strip.x + (flat ? 0 : strip.w / 2), y: strip.y + (flat ? strip.h / 2 : 0), w: flat ? strip.w : 0, h: flat ? 0 : strip.h }, { line: { ...side, color } }, "Line"));
    });
  }
  const outline = parseFloat(style.outlineWidth) || 0;
  if (outline && !/none|auto/.test(style.outlineStyle)) {
    const around = (parseFloat(style.outlineOffset) || 0) + outline / 2;
    items.push(shape(grown(rect, around), { line: { width: outline, color: faded(colorOf(style.outlineColor), opacity), style: style.outlineStyle }, radii: radii.map((radius) => radius && radius + around) as Radii }));
  }
  return items;
}

/**
 * The room around a text frame inside `rect`, with the slack where the text does not start. `aside`
 * is the room that PowerPoint keeps free by itself. Null when the text does not fit.
 */
export function insetsIn(rect: Rect, frame: Box, aside = 0): [left: number, top: number, right: number, bottom: number] | null {
  const { needs, paragraphs } = frame.body!;
  const align = paragraphs[0]!.align;
  const top = frame.y - rect.y;
  let left = frame.x - rect.x - aside;
  let right = rect.x + rect.w - frame.x - frame.w - aside;
  if (needs !== null) {
    if (align === "ctr") left = right = Math.max(0, Math.min(left, right));
    else if (align === "r") left = 0;
    else right = 0;
    if (rect.w - 2 * aside - left - right < needs) return null;
  }
  return left < -0.5 || right < -0.5 ? null : [Math.max(0, left), top, Math.max(0, right), 0];
}

/** Puts text into the shape that is drawn for it, so that the two move as one. */
export function withText(box: Box, frame: Box): Box | null {
  const [first, ...rest] = box.radii;
  const even = rest.every((radius) => Math.abs(radius - first) < 0.25);
  // PowerPoint keeps text out of round corners by itself.
  const round = !even ? 0 : first >= Math.min(box.w, box.h) / 2 - 0.5 && Math.abs(box.w - box.h) < 1 ? box.w * 0.1464 : first * 0.2929;
  const insets = insetsIn(box, frame, round);
  if (!insets || insets[1] < -0.5) return null;
  const middle = Math.abs(insets[1] - (box.y + box.h - frame.y - frame.h)) < 3;
  const top = middle ? 0 : insets[1] - round;
  if (top < -0.5) return null;
  return { ...box, name: "Text", body: { ...frame.body!, wrap: true, anchor: middle ? "ctr" : "t", insets: [insets[0], Math.max(0, top), insets[2], 0] } };
}
