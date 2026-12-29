import { colorIn, css, readColor, type Color, type Look } from "./color";
import { node, px, short, type Css, type Node } from "./html";
import type { Media, Missed } from "./media";
import type { Pack, Part } from "./pack";
import { kid, kids, num, text } from "./xml";

/** Everything that reading a shape needs from around it. */
export interface Where extends Look {
  pack: Pack;
  part: Part;
  media: Media;
  missed: Missed;
  /** Pixels on the slide for one EMU. */
  scale: number;
  /** Numbers the gradients, which need names of their own in one page. */
  next(): number;
}

export type Fill =
  | { kind: "none" }
  | { kind: "color"; color: Color }
  | { kind: "gradient"; stops: { at: number; color: Color }[]; angle: number; scaled: boolean; center: [number, number] | null }
  | { kind: "picture"; src: string | null; node: Element };

const FILLS = new Set(["noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"]);
export const fillNode = (node: Element | null) => kids(node).find(({ localName }) => FILLS.has(localName)) ?? null;

/** The two colors that a picture is drawn in instead of its own. */
export function duotone(blip: Element | null, where: Look): [Color, Color] | undefined {
  const found = kids(kid(blip, "duotone")).map((one) => readColor(one, where));
  return found[0] && found[1] ? [found[0], found[1]] : undefined;
}
const PIXEL = 9525;

/** `w` and `h` are the size of what is filled, which a repeating picture has to know. */
export function readFill(found: Element | null, where: Where, group?: Fill | null, w = 0, h = 0): Fill | null {
  switch (found?.localName) {
    case "noFill": return { kind: "none" };
    case "solidFill": { const color = colorIn(found, where); return color ? { kind: "color", color } : { kind: "none" }; }
    case "grpFill": return group ?? { kind: "none" };
    case "blipFill": {
      const [blip, tile] = [kid(found, "blip"), kid(found, "tile")];
      const by = (name: string) => (num(tile, name) ?? 100000) / 100000 * PIXEL * where.scale;
      return { kind: "picture", node: found, src: where.media.use(where.part, blip, {
        duo: duotone(blip, where),
        ...tile && w && h ? { tile: { w, h, kx: by("sx"), ky: by("sy"), x: (num(tile, "tx") ?? 0) * where.scale, y: (num(tile, "ty") ?? 0) * where.scale } } : {},
      }) };
    }
    case "pattFill": {
      const front = colorIn(kid(found, "fgClr"), where);
      const back = colorIn(kid(found, "bgClr"), where);
      if (!front || !back) return front || back ? { kind: "color", color: (front ?? back)! } : { kind: "none" };
      // A pattern reads as one color from a distance.
      const share = Math.min(0.9, Number(/^pct(\d+)$/.exec(text(found, "prst") ?? "")?.[1] ?? 30) / 100);
      return { kind: "color", color: { rgb: front.rgb.map((one, at) => one * share + back.rgb[at]! * (1 - share)) as Color["rgb"], alpha: 1 } };
    }
    case "gradFill": {
      const stops = kids(kid(found, "gsLst"), "gs").flatMap((stop) => {
        const color = colorIn(stop, where);
        return color ? [{ at: (num(stop, "pos") ?? 0) / 1000, color }] : [];
      }).sort((a, b) => a.at - b.at);
      if (stops.length < 2) return stops[0] ? { kind: "color", color: stops[0].color } : { kind: "none" };
      const path = kid(found, "path");
      const to = kid(path, "fillToRect");
      const side = (name: string) => (num(to, name) ?? 0) / 100000;
      const lin = kid(found, "lin");
      return {
        kind: "gradient", stops, angle: (num(lin, "ang") ?? 0) / 60000, scaled: text(lin, "scaled") === "1",
        center: path ? [(side("l") + 1 - side("r")) / 2, (side("t") + 1 - side("b")) / 2] : null,
      };
    }
    default: return null;
  }
}

/** The way a gradient runs in a box, as the angle that CSS uses. */
function turn({ angle, scaled }: { angle: number; scaled: boolean }, w: number, h: number) {
  const a = angle * Math.PI / 180;
  const real = scaled && w && h ? Math.atan2(w * Math.sin(a), h * Math.cos(a)) * 180 / Math.PI : angle;
  return ((real + 90) % 360 + 360) % 360;
}

export function fillCss(fill: Fill | null, w: number, h: number): string | null {
  if (fill?.kind === "color") return css(fill.color);
  if (fill?.kind !== "gradient") return null;
  const stops = fill.stops.map(({ at, color }) => `${css(color)} ${short(at)}%`).join(", ");
  if (fill.center) return `radial-gradient(at ${short(fill.center[0] * 100)}% ${short(fill.center[1] * 100)}%, ${stops})`;
  return `linear-gradient(${short(turn(fill, w, h))}deg, ${stops})`;
}

/** The fill of a drawn shape. A gradient is an element of its own, which goes first in the drawing. */
export function fillSvg(fill: Fill | null, w: number, h: number, where: Where): { fill: string; defs: Node[] } {
  if (fill?.kind === "color") return { fill: css(fill.color), defs: [] };
  if (fill?.kind !== "gradient") return { fill: "none", defs: [] };
  const id = `gradient-${where.next()}`;
  const stops = fill.stops.map(({ at, color }) => node("stop", { attrs: { offset: `${short(at)}%` }, style: { "stop-color": css(color) } }));
  if (fill.center) {
    const [cx, cy] = fill.center;
    const attrs = { id, cx: short(cx, 2), cy: short(cy, 2), r: short(Math.SQRT2 * Math.max(cx, 1 - cx, cy, 1 - cy), 2) };
    return { fill: `url(#${id})`, defs: [node("radialGradient", { attrs, kids: stops })] };
  }
  const a = turn(fill, w, h) * Math.PI / 180;
  const half = (Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a))) / 2;
  const [x, y] = [Math.sin(a) * half, -Math.cos(a) * half];
  const attrs = { id, gradientUnits: "userSpaceOnUse", x1: short(w / 2 - x), y1: short(h / 2 - y), x2: short(w / 2 + x), y2: short(h / 2 + y) };
  return { fill: `url(#${id})`, defs: [node("linearGradient", { attrs, kids: stops })] };
}

export interface Line { color: string; /** All of it, where the line changes color on its way. */ fill: Fill; width: number; dash: string; cap: string; head: End | null; tail: End | null }
export interface End { type: string; size: number }

export function readLine(own: Element | null, style: Element | null, where: Where): Line | null {
  const ref = kid(style, "lnRef");
  const at = num(ref, "idx") ?? 0;
  const base = at > 0 ? where.theme?.lines[at - 1] ?? null : null;
  const baseLook = { ...where, ph: colorIn(ref, where) };
  const mine = fillNode(own);
  const fill = mine ? readFill(mine, where) : base ? readFill(fillNode(base), baseLook) : null;
  if (!fill || fill.kind === "none" || fill.kind === "picture") return null;
  const color = fill.kind === "color" ? fill.color : [...fill.stops].sort((a, b) => b.color.alpha - a.color.alpha)[0]!.color;
  if (color.alpha === 0) return null;
  const width = num(own, "w") ?? num(base, "w") ?? 9525;
  const end = (name: string): End | null => {
    const found = kid(own, name) ?? kid(base, name);
    const type = text(found, "type") ?? "none";
    const size = { sm: 2, med: 3, lg: 5 }[text(found, "len") ?? "med"] ?? 3;
    return type === "none" ? null : { type, size };
  };
  const dash = text(kid(own, "prstDash") ?? kid(base, "prstDash"), "val") ?? (kid(own, "custDash") ? "dash" : "solid");
  return { color: css(color), fill, width: Math.max(width * where.scale, 0.75), dash, cap: text(own, "cap") ?? "flat", head: end("headEnd"), tail: end("tailEnd") };
}

const DASHES: Record<string, number[]> = {
  dot: [1, 3], sysDot: [1, 1], dash: [4, 3], sysDash: [3, 1], lgDash: [8, 3], dashDot: [4, 3, 1, 3], sysDashDot: [3, 1, 1, 1], lgDashDot: [8, 3, 1, 3], lgDashDotDot: [8, 3, 1, 3, 1, 3], sysDashDotDot: [3, 1, 1, 1, 1, 1],
};
export const borderCss = (line: Line) => `${px(line.width)} ${DASHES[line.dash] ? /dot$/i.test(line.dash) && !/dash/i.test(line.dash) ? "dotted" : "dashed" : "solid"} ${line.color}`;

export function strokeCss(line: Line | null): Css {
  if (!line) return {};
  const style: Css = { stroke: line.color, "stroke-width": px(line.width) };
  const dash = DASHES[line.dash];
  if (dash) style["stroke-dasharray"] = dash.map((one) => short(one * line.width)).join(" ");
  if (line.cap === "rnd") style["stroke-linecap"] = "round";
  return style;
}

/** The shadow or glow of a shape. `box` is for a plain box, else it follows what is drawn. */
export function shadowCss(own: Element | null, style: Element | null, where: Where, box: boolean): Css {
  const ref = kid(style, "effectRef");
  const at = num(ref, "idx") ?? 0;
  const mine = kid(own, "effectLst");
  const list = mine ?? (at > 0 ? kid(where.theme?.effects[at - 1], "effectLst") : null);
  const look = mine ? where : { ...where, ph: colorIn(ref, where) };
  if (kid(list, "reflection") || kid(list, "softEdge")) where.missed.add("Reflections and soft edges");
  const shadow = kid(list, "outerShdw");
  const glow = kid(list, "glow");
  const color = colorIn(shadow ?? glow, look);
  if (!color || color.alpha === 0) return {};
  const far = (num(shadow, "dist") ?? 0) * where.scale;
  const way = (num(shadow, "dir") ?? 0) / 60000 * Math.PI / 180;
  const blur = (num(shadow, "blurRad") ?? num(glow, "rad") ?? 0) * where.scale;
  const place = `${px(far * Math.cos(way))} ${px(far * Math.sin(way))}`;
  return box ? { "box-shadow": `${place} ${px(blur)} ${css(color)}` } : { filter: `drop-shadow(${place} ${px(blur / 2)} ${css(color)})` };
}

/** The fill of a shape: its own, or the one its style takes from the theme. */
export function shapeFill(own: Element | null, style: Element | null, where: Where, group?: Fill | null, w = 0, h = 0): Fill | null {
  const mine = fillNode(own);
  return mine ? readFill(mine, where, group, w, h) : themeFill(kid(style, "fillRef"), where, w, h);
}

export function themeFill(ref: Element | null, where: Where, w = 0, h = 0): Fill | null {
  const at = num(ref, "idx") ?? 0;
  const { theme } = where;
  if (!at || !theme) return null;
  const found = at > 1000 ? theme.backgrounds[at - 1001] : theme.fills[at - 1];
  return readFill(found ?? null, { ...where, part: theme.part, ph: readColor(kids(ref)[0], where) }, null, w, h);
}
