import { drawChart } from "./chart";
import { readChart } from "./chartData";
import type { Design, Layout } from "./design";
import { kindOf } from "./design";
import { fillNode, shapeFill, type Fill, type Where } from "./fill";
import { node, px, type Node } from "./html";
import { placeholder, type Part } from "./pack";
import { gone, readPicture } from "./picture";
import { groupFrame, placeCss, readPlace, type Frame, type Place } from "./place";
import { drawShape } from "./shape";
import { fromStyle, type Props } from "./style";
import { readTable } from "./table";
import { readBox, readText } from "./text";
import type { Steps } from "./timing";
import { all, flag, kid, kids, relation, text } from "./xml";
import { WIDTH, HEIGHT } from "../deck";

export interface Walk {
  where: Where;
  design: Design;
  layout: Layout;
  frame: Frame;
  steps: Steps | null;
  /** The first heading of a deck is its title. */
  heading: "h1" | "h2";
  /** Things directly on the slide, to find them again on the next one. */
  named: { name: string; kind: string; node: Node }[] | null;
  /** The room beside a slide that is less wide than ours. */
  side: number;
  group?: Fill | null;
  depth: number;
}

const DEEP = 24;

/** Everything in a tree of shapes, from the back to the front. */
export function readShapes(parent: Element | null, walk: Walk, wanted: (shape: Element) => boolean = () => true): Node[] {
  if (walk.depth > DEEP) return [];
  return kids(parent).flatMap((shape) => {
    if (!wanted(shape)) return [];
    const about = all(kids(shape).find(({ localName }) => /^nv/.test(localName)), "cNvPr")[0] ?? null;
    if (flag(about, "hidden")) return [];
    const made = read(shape, walk, text(about, "descr") ?? "");
    if (!made) return [];
    const step = walk.steps?.shapes.get(text(about, "id") ?? "");
    if (step) Object.assign(made.attrs, step);
    if (walk.depth === 0) walk.named?.push({ name: text(about, "name") ?? "", kind: shape.localName, node: made });
    return [made];
  });
}

function read(shape: Element, walk: Walk, alt: string): Node | null {
  const { where } = walk;
  switch (shape.localName) {
    case "sp": case "cxnSp": return readSp(shape, walk);
    case "pic": {
      const place = placeOf(kid(shape, "spPr", "xfrm"), shape, walk);
      return place && cropped(readPicture(shape, place, where, alt), place, walk);
    }
    case "grpSp": return readGroup(shape, walk);
    case "graphicFrame": return readFrame(shape, walk, alt);
    case "contentPart": where.missed.add("Handwriting"); return null;
    default: return null;
  }
}

/** The place of a shape, or of the placeholder that it follows. */
function placeOf(own: Element | null, shape: Element, { frame, layout, design }: Walk): Place | null {
  const mine = readPlace(own);
  if (mine) return frame(mine);
  const mark = placeholder(shape);
  if (!mark) return null;
  const above = design.follows(layout, mark);
  const found = readPlace(kid(above, "spPr", "xfrm")) ?? readPlace(kid(design.masterShape(layout.master, kindOf(placeholder(above ?? shape))), "spPr", "xfrm"));
  return found && frame(found);
}

/** What a placeholder does not say about its look, it takes from the layout and the master. */
function inherited(own: Element | null, above: (Element | null)[], styled: boolean): Element | null {
  if (!own || !above.some(Boolean)) return own;
  const made = own.cloneNode(true) as Element;
  for (const from of above.map((one) => kid(one, "spPr"))) {
    if (!from) continue;
    if (!kid(made, "prstGeom") && !kid(made, "custGeom")) { const geometry = kid(from, "prstGeom") ?? kid(from, "custGeom"); if (geometry) made.append(geometry.cloneNode(true)); }
    // The style of the shape itself comes before the look of what it follows.
    if (styled) continue;
    const fill = fillNode(from);
    if (!fillNode(made) && fill && fill.localName !== "blipFill") made.append(fill.cloneNode(true));
    for (const name of ["ln", "effectLst"]) { const found = kid(from, name); if (!kid(made, name) && found) made.append(found.cloneNode(true)); }
  }
  return made;
}

function readSp(shape: Element, walk: Walk): Node | null {
  const { where, design, layout, steps, frame, side } = walk;
  const mark = placeholder(shape);
  const above = mark && design.follows(layout, mark);
  const kind = mark ? kindOf(above ? placeholder(above) : mark) : "text";
  const top = mark && design.masterShape(layout.master, kind);
  let place = placeOf(kid(shape, "spPr", "xfrm"), shape, walk);
  if (!place) return null;
  const style = kid(shape, "style");
  const body = kid(shape, "txBody");
  const base = above ? layout.bases.get(above) ?? design.base(layout.master, kind) : design.base(layout.master, kind);
  const box = readBox([kid(body, "bodyPr"), kid(above, "txBody", "bodyPr"), kid(top, "txBody", "bodyPr")], where);
  const look: Props[][] = [];
  // Where a slide turns light and dark around, the colors of its text are read again.
  if (where.map !== layout.map) look.push(mark ? design.levels(layout.master, above, kind, where) : design.freeText(where));
  if (style) look.push(fromStyle(style, where));
  const id = text(all(shape, "cNvPr")[0], "id") ?? "";
  if (kid(body, "bodyPr", "prstTxWarp") && text(kid(body, "bodyPr", "prstTxWarp"), "prst") !== "textNoShape") where.missed.add("Text bent into a shape, now straight");
  const words = readText(body, where, { base, body: box, style: look.length ? look.reduce((a, b) => a.map((one, at) => ({ ...one, ...b[at] }))) : undefined, heading: kind === "title" ? walk.heading : null, steps: steps?.paragraphs.get(id) });
  if (words && kind === "title") Object.assign(words.attrs, steps?.paragraphs.get(id)?.get(0));
  const own = inherited(kid(shape, "spPr"), [above, top], !!style);

  // A bar over the whole of a narrower slide goes over the whole of ours.
  if (side > 0 && walk.depth === 0 && !words && !place.turn && place.x <= side + 1 && place.x + place.w >= WIDTH - side - 1) place = { ...place, x: 0, w: WIDTH };
  const drawing = drawShape(own, style, place, where, walk.group ?? null);
  if (!drawing) return null;
  const made = drawing.node;
  const painted = !!(made.kids.length || made.style.background || made.style.border);
  if (!words) return painted ? trimmed(made, place, walk) : null;

  const other = readPlace(kid(shape, "txXfrm"));
  // Text that stands is text in a lying box, turned. A shape on its head has its text on its head.
  const upended = (box.vertical === "vert" ? 90 : box.vertical === "vert270" ? 270 : 0) + (place.flipV ? 180 : 0);
  if (drawing.plain && !(painted && upended) && !other) {
    let position = made.style;
    if (!box.wrap && !painted && !upended && (!place.turn || words.style["text-align"] === "center")) {
      // The words were measured with a font that may not be here, so the box gets room to spare.
      const spare = place.w * 0.3 + 12;
      const align = words.style["text-align"] ?? base.levels[0]!.text["text-align"];
      position = { ...position, ...placeCss({ ...place, x: align === "left" ? place.x : place.x - (align === "center" ? spare / 2 : spare), w: place.w + spare }) };
    }
    if (upended) position = { ...position, ...placeCss(turnedBy(place, upended)) };
    words.style = { ...position, ...words.style };
    return words;
  }
  const [l, t, r, b] = drawing.room;
  let inside: Place = { x: l, y: t, w: Math.max(0, place.w - l - r), h: Math.max(0, place.h - t - b), turn: 0, flipH: false, flipV: false };
  // A mirrored shape mirrors the room for its text and not the text.
  if (place.flipH) inside.x = r;
  if (place.flipV) inside.y = b;
  if (other) { const at = frame(other); inside = { ...at, x: at.x - place.x, y: at.y - place.y, turn: at.turn }; }
  inside = turnedBy(inside, upended);
  words.style = { ...placeCss(inside), ...words.style };
  if (!painted && !other) made.style = placeCss(place);
  made.cls = ["shape"];
  made.kids.push(words);
  return made;
}

/** The same box for text that is turned inside it. */
function turnedBy(place: Place, angle: number): Place {
  const { x, y, w, h, turn } = place;
  return angle % 180 ? { ...place, x: x + (w - h) / 2, y: y + (h - w) / 2, w: h, h: w, turn: turn + angle } : { ...place, turn: turn + angle };
}

function readGroup(shape: Element, walk: Walk): Node | null {
  const xfrm = kid(shape, "grpSpPr", "xfrm");
  const place = readPlace(xfrm) ? placeOf(xfrm, shape, walk) : { ...walk.frame({ x: 0, y: 0, w: 0, h: 0, turn: 0, flipH: false, flipV: false }) };
  if (!place) return null;
  const fill = fillNode(kid(shape, "grpSpPr")) ? shapeFill(kid(shape, "grpSpPr"), null, walk.where, walk.group) : walk.group;
  const frame = readPlace(xfrm) ? groupFrame(place, xfrm) : walk.frame;
  const inner = readShapes(shape, { ...walk, frame, group: fill, depth: walk.depth + 1 });
  return inner.length ? node("div", { cls: ["group"], style: placeCss(place), kids: inner }) : null;
}

/** Tables, charts and drawings that other programs made. */
function readFrame(shape: Element, walk: Walk, alt: string): Node | null {
  const { where, design, layout } = walk;
  const place = placeOf(kid(shape, "xfrm"), shape, walk);
  const data = kid(shape, "graphic", "graphicData");
  if (!place) return null;
  const table = kid(data, "tbl");
  if (table) {
    const made = readTable(table, where, design.base(layout.master, "table"));
    const { height: _height, ...position } = placeCss(place);
    made.style = { ...position, ...made.style };
    if (alt) made.attrs["aria-label"] = alt;
    return made;
  }
  const chart = kid(data, "chart");
  if (chart) {
    const rel = where.part.rels.get(relation(chart, "id") ?? "");
    const part = rel && !rel.external ? where.pack.part(rel.target) : null;
    const found = part && readChart(part.root, { ...where, part, map: { ...where.map, ...mapIn(part) } });
    if (found) {
      if (kid(part!.root, "spPr", "blipFill")) where.missed.add("Pictures behind charts");
      const made = drawChart(found, place.w, place.h, alt);
      made.style = placeCss(place);
      return made;
    }
    where.missed.add("Charts of a kind other than bars, lines, areas, points and pies");
    return gone(place, alt || "Chart");
  }
  const diagram = kid(data, "relIds");
  if (diagram) {
    const named = where.part.rels.get(relation(diagram, "dm") ?? "");
    const model = named && !named.external ? where.pack.part(named.target) : null;
    const id = text(all(model?.root, "dataModelExt")[0], "relId");
    const target = (id ? where.part.rels.get(id) : null)?.target;
    const part: Part | null = target ? where.pack.part(target) : where.pack.beside(where.part, "diagramDrawing");
    const inner = part ? readShapes(kid(part.root, "spTree"), {
      ...walk, where: { ...where, part }, frame: (one) => ({ ...one, x: one.x * where.scale, y: one.y * where.scale, w: one.w * where.scale, h: one.h * where.scale }), depth: walk.depth + 1, steps: null,
    }) : [];
    if (inner.length) return node("div", { cls: ["group"], style: placeCss(place), ...alt ? { attrs: { "aria-label": alt } } : {}, kids: inner });
    where.missed.add("SmartArt without a drawing of it in the file");
    return gone(place, alt || "SmartArt");
  }
  const picture = all(data, "pic")[0];
  if (picture) {
    where.missed.add("Objects from other programs, now a picture");
    return readPicture(picture, place, where, alt || "Object from another program");
  }
  where.missed.add("Objects from other programs");
  return gone(place, alt || "Object from another program");
}
const mapIn = (part: Part) => Object.fromEntries([...kid(part.root, "clrMapOvr")?.attributes ?? []].map(({ localName, value }) => [localName, value]));

const outside = ({ x, y, w, h }: Place) => x >= WIDTH || y >= HEIGHT || x + w <= 0 || y + h <= 0;
const within = (place: Place) => {
  const [x, y] = [Math.max(0, place.x), Math.max(0, place.y)];
  return { ...place, x, y, w: Math.min(WIDTH, place.x + place.w) - x, h: Math.min(HEIGHT, place.y + place.h) - y };
};
const same = (a: Place, b: Place) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) < 1;

/** A plain colored box ends at the edge of the slide, so that nothing seems not to fit. */
function trimmed(made: Node, place: Place, { depth, where }: Walk): Node | null {
  if (depth || place.turn) return made;
  if (outside(place)) { where.missed.add("Things that lay beside a slide"); return null; }
  const { background, border } = made.style;
  if (made.kids.length || !background || /gradient/.test(background) || border || made.style["border-radius"]) return made;
  const kept = within(place);
  if (!same(kept, place)) Object.assign(made.style, placeCss(kept));
  return made;
}

/** The part of a picture that lies outside the slide is cut away. */
function cropped(made: Node, place: Place, { depth, where }: Walk): Node | null {
  if (depth || place.turn || made.tag === "p") return made;
  if (outside(place)) { where.missed.add("Things that lay beside a slide"); return null; }
  const kept = within(place);
  if (same(kept, place) || made.style["border-radius"] || made.style["clip-path"] || made.style.outline || made.style.transform) return made;
  const [dx, dy] = [place.x - kept.x, place.y - kept.y];
  if (made.tag === "img") {
    const { left: _left, top: _top, width, height, ...rest } = made.style;
    return node("div", { cls: ["crop"], style: placeCss(kept), kids: [{ ...made, style: { left: px(dx), top: px(dy), width: width!, height: height!, ...rest } }] });
  }
  const image = made.kids[0] as Node;
  image.style.left = px(parseFloat(image.style.left!) + dx);
  image.style.top = px(parseFloat(image.style.top!) + dy);
  Object.assign(made.style, placeCss(kept));
  return made;
}
