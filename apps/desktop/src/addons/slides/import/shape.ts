import { borderCss, fillCss, fillSvg, readLine, shadowCss, shapeFill, strokeCss, type End, type Fill, type Line, type Where } from "./fill";
import { node, px, short, type Css, type Node } from "./html";
import { customPaths, type Outline } from "./path";
import { pictureIn } from "./picture";
import { flipped, placeCss, type Place } from "./place";
import { adjust, BOXES, PRESETS, rounding } from "./presets";
import { kid, text } from "./xml";

/** A drawing without any width or height shows nothing, so a straight line gets one pixel. */
const svg = (w: number, h: number, inner: Node[], flip: string): Node => node("svg", {
  attrs: { viewBox: `0 0 ${short(Math.max(1, w))} ${short(Math.max(1, h))}`, "aria-hidden": "true" },
  style: { ...w < 1 || h < 1 ? { width: px(Math.max(1, w)), height: px(Math.max(1, h)) } : {}, ...flip ? { transform: flip } : {} }, kids: inner,
});

const HEADS: Record<string, (s: number) => string> = {
  triangle: (s) => `M0 0 L${-s} ${s / 2} L${-s} ${-s / 2} Z`, stealth: (s) => `M0 0 L${-s} ${s / 2} L${-s * 0.6} 0 L${-s} ${-s / 2} Z`, arrow: (s) => `M${-s} ${s / 2} L0 0 L${-s} ${-s / 2}`,
  diamond: (s) => `M${s / 2} 0 L0 ${s / 2} L${-s / 2} 0 L0 ${-s / 2} Z`, oval: (s) => `M${-s / 2} 0 A${s / 2} ${s / 2} 0 1 1 ${s / 2} 0 A${s / 2} ${s / 2} 0 1 1 ${-s / 2} 0 Z`,
};

/** The heads of an arrow, drawn as paths of their own, since a marker would need a name in the page. */
function heads(d: string, line: Line): { d: string; nodes: Node[] } {
  const numbers = [...d.matchAll(/([MLC])([^A-Z]*)/g)].flatMap(([, , points]) => points!.trim().split(/[\s,]+/).map(Number));
  if (/[AZQ]/.test(d) || numbers.length < 4) return { d, nodes: [] };
  const nodes: Node[] = [];
  let made = d;
  const put = (end: End, at: [number, number], from: [number, number], first: boolean) => {
    const size = Math.max(end.size * line.width, end.size * 2);
    const angle = Math.atan2(at[1] - from[1], at[0] - from[0]);
    const shape = (HEADS[end.type] ?? HEADS.triangle!)(Number(short(size)));
    const open = end.type === "arrow";
    nodes.push(node("path", {
      attrs: { d: shape, transform: `translate(${short(at[0])} ${short(at[1])}) rotate(${short(angle * 180 / Math.PI)})` },
      style: open ? { fill: "none", stroke: line.color, "stroke-width": px(line.width) } : { fill: line.color },
    }));
    // The line stops inside its head, so that the tip stays sharp.
    if (end.type === "triangle" || end.type === "stealth") {
      const [x, y] = [at[0] - Math.cos(angle) * size * 0.6, at[1] - Math.sin(angle) * size * 0.6];
      made = first ? made.replace(/^M[^A-Z]*/, `M${short(x)} ${short(y)} `) : made.replace(/(-?[\d.]+) (-?[\d.]+)\s*$/, `${short(x)} ${short(y)}`);
    }
  };
  const last = numbers.length;
  if (line.head) put(line.head, [numbers[0]!, numbers[1]!], [numbers[2]!, numbers[3]!], true);
  if (line.tail) put(line.tail, [numbers[last - 2]!, numbers[last - 1]!], [numbers[last - 4]!, numbers[last - 3]!], false);
  return { d: made, nodes };
}

export interface Drawing {
  /** The element of the shape, with its place, fill and line. */
  node: Node;
  /** Text can go into the element itself. */
  plain: boolean;
  room: [number, number, number, number];
}

/** A gradient in a plain box runs the other way when the box is mirrored. */
function mirrored(fill: Fill | null, { flipH, flipV }: Place): Fill | null {
  if (fill?.kind !== "gradient" || (!flipH && !flipV)) return fill;
  const angle = flipH ? 180 - fill.angle : fill.angle;
  return { ...fill, angle: flipV ? -angle : angle };
}

const straight = (name: string) => name === "line" || name === "straightConnector1";

/** Draws a shape: a plain box as CSS and everything else as SVG. Null when there is nothing to see. */
export function drawShape(own: Element | null, style: Element | null, place: Place, where: Where, group: Fill | null): Drawing | null {
  const geometry = kid(own, "prstGeom");
  const custom = kid(own, "custGeom");
  const name = text(geometry, "prst") ?? "rect";
  const { w, h } = place;
  const fill = shapeFill(own, style, where, group, w, h);
  const line = readLine(kid(own, "ln"), style, where);
  const position = placeCss(place);
  const seen = fill && fill.kind !== "none" && !(fill.kind === "color" && fill.color.alpha === 0);
  const flip = flipped(place);

  if (!custom && (BOXES.has(name) || !PRESETS[name])) {
    if (!BOXES.has(name)) where.missed.add("Unusual shapes, now plain boxes");
    const look: Css = { ...position };
    const round = rounding(name, w, h, adjust(geometry));
    if (round) look["border-radius"] = round;
    const paint = fillCss(mirrored(fill, place), w, h);
    if (paint) look.background = paint;
    if (line) {
      // Office draws a line on the edge, half inside and half outside.
      const half = line.width / 2;
      Object.assign(look, placeCss({ ...place, x: place.x - half, y: place.y - half, w: w + line.width, h: h + line.width }), { border: borderCss(line) });
    }
    if (seen || line) Object.assign(look, shadowCss(own, style, where, true));
    const edge = name === "ellipse" || name === "flowChartConnector" ? 0.146 : 0;
    const room: Drawing["room"] = [w * edge, h * edge, w * edge, h * edge];
    const box = node("div", { style: look });
    if (fill?.kind === "picture" && fill.src) {
      look.overflow = "hidden";
      box.kids.push(pictureIn(fill.node, fill.src, "", w, h).image);
      return { node: box, plain: false, room };
    }
    return { node: box, plain: !edge, room };
  }

  // A line that runs straight along the slide is a thin box, which is easier to change than a drawing.
  if (!custom && straight(name) && line && !line.head && !line.tail && line.dash === "solid" && (h < 0.5 || w < 0.5) && !place.turn) {
    const across = h < 0.5;
    const flat = { ...place, x: across ? place.x : place.x - line.width / 2, y: across ? place.y - line.width / 2 : place.y, w: across ? w : line.width, h: across ? line.width : h };
    return { node: node("div", { cls: ["line"], style: { ...placeCss(flat), background: fillCss(line.fill, flat.w, flat.h) ?? line.color, ...shadowCss(own, style, where, true) } }), plain: false, room: [0, 0, 0, 0] };
  }
  const outline: Outline = custom ? customPaths(custom, w, h, where.scale) : PRESETS[name]!(w, h, adjust(geometry), Math.min(w, h));
  const inner: Node[] = [];
  const shown = outline.paths.filter(({ d }) => d);
  if (fill?.kind === "picture" && fill.src) {
    const { image } = pictureIn(fill.node, fill.src, "", w, h);
    const clip = node("div", { style: { left: "0", top: "0", width: "100%", height: "100%", "clip-path": `path("${shown.filter(({ filled }) => filled).map(({ d }) => d).join(" ")}")` }, kids: [image] });
    if (flip) clip.style.transform = flip;
    inner.push(clip);
  }
  const { fill: paint, defs } = fillSvg(fill, w, h, where);
  const art: Node[] = [...defs];
  if (paint !== "none" || line) for (const { d, filled, stroked, shade } of shown) {
    const arrow = line && stroked && (line.head || line.tail) ? heads(d, line) : { d, nodes: [] };
    const look: Css = { fill: filled ? paint : "none", ...stroked ? strokeCss(line) : {} };
    if (look.fill === "none" && !look.stroke) continue;
    art.push(node("path", { attrs: { d: arrow.d, ...d.split("Z").length > 2 ? { "fill-rule": "evenodd" } : {} }, style: look }), ...arrow.nodes);
    // A side in light or shadow is the same path again, in white or black that lets the color through.
    if (shade && filled && paint !== "none") art.push(node("path", { attrs: { d }, style: { fill: shade > 0 ? `rgb(255 255 255 / ${shade})` : `rgb(0 0 0 / ${-shade})` } }));
  }
  if (art.length > defs.length) inner.push(svg(w, h, art, flip));
  const shadow = inner.length ? shadowCss(own, style, where, false) : {};
  return { node: node("div", { cls: ["shape"], style: { ...position, ...shadow }, kids: inner }), plain: false, room: outline.room ?? [0, 0, 0, 0] };
}
