import { boxOf, clipOf, fillsOf, grown, picture, rectOf, shape, through, withText, type Clip } from "./boxes";
import { colorOf, faded, radiiOf, shadowOf, turnOf } from "./css";
import { bulletOf, childrenOf, holdsSpecial, inLine, itemOf, listOf, plain, special, stepOf, under } from "./flow";
import { Fonts } from "./fonts";
import { films } from "./frame";
import { placed, SQUARE, transformed, type Entrance, type Group, type Item, type Rect, type SlideModel } from "./model";
import { playsInOffice, type FilmOn } from "./sources";
import { drawn, fitted, png, simple, svgPicture, svgText } from "./picture";
import { tableOf } from "./table";
import { alignOf, frameOf, isElement, rowsOf, styleOf, Texts, uneven, type Block } from "./text";
import { isSound } from "../media";
import { transitionOf } from "../motion";

interface Layer { z: number; items: Item[] }
/** Where things are drawn: `items` in the order of the page, `layers` above or below them. */
interface Space { items: Item[]; layers: Layer[]; clip: Clip | null }

const AS_PICTURE = /^(canvas|input|textarea|select|progress|meter|math)$/i;
const READ_BY_OFFICE = /^data:image\/(png|jpe?g|gif)[;,]/i;

const TURNS = ["transform", "translate", "rotate", "scale"];

const flat = ({ items, layers }: Space) => {
  const sorted = [...layers].sort((a, b) => a.z - b.z);
  return [...sorted.filter(({ z }) => z < 0).flatMap((layer) => layer.items), ...items, ...sorted.filter(({ z }) => z >= 0).flatMap((layer) => layer.items)];
};
const own = (item: Item): boolean => Boolean(item.step || item.morph || (item.kind === "box" && item.body?.paragraphs.some(({ step }) => step)) || (item.kind === "group" && item.items.some(own)));

function together(items: Item[]): Group {
  const x = Math.min(...items.map((item) => item.x));
  const y = Math.min(...items.map((item) => item.y));
  const w = Math.max(...items.map((item) => item.x + item.w)) - x;
  const h = Math.max(...items.map((item) => item.y + item.h)) - y;
  return { ...placed({ x, y, w, h }, "Group"), kind: "group", items };
}

/** What comes or moves as one becomes one thing in PowerPoint, unless parts of it do so on their own. */
function joined(items: Item[], step: Entrance | null, morph: string | null): Item[] {
  if (!items.length || (!step && !morph)) return items;
  if (items.length === 1 && !own(items[0]!)) return [{ ...items[0]!, step, morph }];
  if (!items.some(own)) return [{ ...together(items), step, morph }];
  if (!step) return items;
  const later = (one: Entrance | null): Entrance => one && one.order > step.order ? one : step;
  return items.map((item) => item.kind === "box" && item.body?.paragraphs.some((paragraph) => paragraph.step)
    ? { ...item, body: { ...item.body, paragraphs: item.body.paragraphs.map((paragraph) => ({ ...paragraph, step: later(paragraph.step) })) } }
    : { ...item, step: later(item.step) });
}

class Measure {
  private fonts: Fonts;
  private texts: Texts;
  private opacities = new Map<Element, number>();
  private title: Element | null;

  constructor(private slide: HTMLElement, private notes: string[]) {
    this.fonts = new Fonts(slide.ownerDocument);
    this.texts = new Texts(this.fonts, (node) => this.opacity(node));
    this.title = [..."123"].map((level) => [...slide.querySelectorAll(`h${level}`)].find((node) => styleOf(node).display !== "none" && node.textContent?.trim())).find(Boolean) ?? null;
  }

  private opacity(node: Element): number {
    const before = this.opacities.get(node);
    if (before !== undefined) return before;
    const value = Number(styleOf(node).opacity) * (node.parentElement ? this.opacity(node.parentElement) : 1);
    this.opacities.set(node, value);
    return value;
  }

  async all(): Promise<SlideModel> {
    const { slide } = this;
    const style = styleOf(slide);
    const rect = rectOf(slide);
    const space: Space = { items: [], layers: [], clip: null };
    const fills = fillsOf(style, rect);
    let background: SlideModel["background"] = { kind: "solid", color: { r: 255, g: 255, b: 255, a: 1 } };
    for (const node of [slide.ownerDocument.documentElement, slide.ownerDocument.body]) {
      const color = colorOf(styleOf(node).backgroundColor);
      if (color.a === 1) background = { kind: "solid", color };
    }
    const whole = fills?.length === 1 && (fills[0]!.kind === "solid" ? fills[0]!.color.a === 1 : fills[0]!.stops.every(([, { a }]) => a === 1));
    if (whole) background = fills[0]!;
    else if (!fills) {
      const data = await drawn(slide, rect, rect, true);
      if (data) background = { kind: "picture", data };
    } else space.items.push(...fills.map((fill) => shape(rect, { fill }, "Background")));
    // Only what is left of the slide's own box: its border.
    space.items.push(...(await boxOf(slide, rect, 1, null)).filter((item) => item.kind === "box" && (item.line || item.name === "Line")).map((item) => item.name === "Line" ? item : { ...item, fill: null } as Item));
    await this.inside(slide, space);
    return { background, items: flat(space), transition: transitionOf(slide), notes: this.notes };
  }

  private async visit(node: HTMLElement, space: Space): Promise<void> {
    const style = styleOf(node);
    if (style.display === "none") return;
    if (style.display === "contents") return this.inside(node, space);
    const step = stepOf(node);
    const morph = node.getAttribute("data-morph");
    const above = style.position !== "static" || (style.zIndex !== "auto" && /flex|grid/.test(styleOf(node.parentElement!).display));
    const { transform, translate, rotate, scale, transformOrigin } = style;
    const upright = (on: boolean) => { for (const name of TURNS) node.style.setProperty(name, on ? "none" : before[name]!, on ? "important" : priority[name]); };
    const before = Object.fromEntries(TURNS.map((name) => [name, node.style.getPropertyValue(name)])) as Record<string, string>;
    const priority = Object.fromEntries(TURNS.map((name) => [name, node.style.getPropertyPriority(name)])) as Record<string, string>;
    const bent = [transform, translate, rotate, scale].some((value) => value && value !== "none");
    // Measured upright, and then turned as the page does.
    if (bent) upright(true);
    const flatRect = rectOf(node);
    const turn = turnOf({ transform, translate, rotate, scale, transformOrigin }, flatRect);
    const apart = Boolean(step) || morph !== null || (above && style.zIndex !== "auto") || style.opacity !== "1" || bent;
    const items: Item[] = above || apart ? [] : space.items;
    if (above || apart) space.layers.push({ z: above && style.zIndex !== "auto" ? Number(style.zIndex) : 0, items });
    const within: Space = { items, layers: apart ? [] : space.layers, clip: space.clip };
    if (!turn) {
      upright(false);
      const data = await this.asPicture(node, 0, flatRect);
      if (data) within.items.push(...data);
    } else {
      if (bent) within.clip = null;
      await this.content(node, style, within);
      if (bent) {
        upright(false);
        within.items = flat(within).map((item) => transformed(item, turn));
        within.layers = [];
      }
    }
    if (apart) items.splice(0, items.length, ...joined(flat(within), step, morph));
  }

  private async asPicture(node: HTMLElement, around: number, upright = rectOf(node)): Promise<Item[] | null> {
    const area = grown(rectOf(node), around);
    if (!area.w || !area.h) return [];
    const data = await drawn(node, area, upright, false);
    return data === null ? null : [picture(area, data, { opacity: this.opacity(node), alt: node.getAttribute("aria-label") ?? node.textContent?.replace(/\s+/g, " ").trim().slice(0, 300) ?? "" })];
  }

  private async content(node: HTMLElement, style: CSSStyleDeclaration, space: Space) {
    const off = (value: string) => !value || value === "none";
    const effect = !off(style.filter) || !off(style.clipPath) || !off(style.maskImage) || style.mixBlendMode !== "normal" || style.writingMode !== "horizontal-tb";
    if (effect || AS_PICTURE.test(node.tagName)) {
      const items = style.visibility === "hidden" ? [] : await this.asPicture(node, off(style.filter) ? 0 : 48);
      if (items) { space.items.push(...items); return; }
    }
    const opacity = this.opacity(node);
    if (isSound(node)) {
      const sound = node.querySelector("audio");
      const items = style.visibility === "hidden" ? [] : await this.asPicture(node, 0);
      if (items) { space.items.push(...items.map((item) => item.kind === "picture" && sound ? { ...item, plays: playsOf(sound) } : item)); return; }
    }
    if (node.tagName === "TABLE") {
      const items = await tableOf(node as HTMLTableElement, this.texts, this.fonts, opacity);
      if (items) {
        space.items.push(...items);
        const { caption } = node as HTMLTableElement;
        if (caption) await this.visit(caption, space);
        return;
      }
    }
    const from = space.items.length;
    const layers = space.layers.length;
    const rects = style.display === "inline" && !/^(IMG|svg|VIDEO)$/.test(node.tagName) ? [...node.getClientRects()].map(({ left, top, width, height }) => ({ x: left, y: top, w: width, h: height })) : [rectOf(node)];
    for (const rect of rects) space.items.push(...await boxOf(node, rect, opacity, space.clip));
    if (style.visibility !== "hidden" && /^(img|svg|video)$/i.test(node.tagName)) return this.media(node, style, opacity, space, space.items.length === from);
    const boxes = space.items.length - from;
    await this.inside(node, { ...space, clip: clipOf(node, style, space.clip) });
    const [box, text, more] = space.items.slice(from);
    if (boxes === 1 && !more && space.layers.length === layers && box?.kind === "box" && !box.body && box.name !== "Line" && text?.kind === "box" && text.body && !own(text)) {
      const one = withText(box, text);
      if (one) space.items.splice(from, 2, { ...one, title: text.title });
    }
    if (node === this.title) {
      const [only, other] = space.items.slice(from);
      if (only?.kind === "box" && only.body && !other) only.title = true;
    }
  }

  private async inside(node: Element, space: Space) {
    let line: Node[] = [];
    let blocks: Block[] = [];
    const end = async () => {
      if (blocks.length) { space.items.push(frameOf(blocks, this.texts, this.fonts, rectOf(blocks[0]!.node))); blocks = []; }
      if (line.length) { const nodes = line; line = []; await this.line(node, nodes, space); }
    };
    if (/^(UL|OL)$/.test(node.tagName)) {
      const list = listOf(node, this.fonts);
      if (list) { space.items.push({ ...frameOf(list, this.texts, this.fonts, rectOf(node)), name: "List" }); return; }
    }
    for (const child of childrenOf(node)) {
      if (inLine(child)) {
        if (blocks.length && child.nodeValue?.trim() !== "") await end();
        if (!blocks.length && (line.length || !isBlank(child))) line.push(child);
        continue;
      }
      if (!isElement(child)) continue;
      if (child.tagName === "P" && !child.hasAttribute("data-step") && styleOf(child).display === "block" && plain(child)) {
        if (line.length) await end();
        const block: Block = { node: child, rows: rowsOf([child]), ...bulletOf(child, this.fonts), level: 0, step: null };
        if (!block.rows.length) continue;
        if (uneven(block.rows, alignOf(styleOf(child)))) { await end(); await this.line(child, [...child.childNodes], space); continue; }
        if (blocks.length && !(under([...blocks, block]) && styleOf(node).display !== "grid")) await end();
        // Text under a list mark carries it.
        if (!blocks.length && itemOf(child)) { await this.line(child, [...child.childNodes], space); continue; }
        blocks.push(block);
        continue;
      }
      await end();
      await this.visit(child, space);
    }
    await end();
  }

  /** Running text, in one frame when it is only text and otherwise in pieces around what stands in it. */
  private async line(node: Element, nodes: Node[], space: Space) {
    const item = itemOf(node);
    const mark = item && childrenOf(node).find((child) => !isBlank(child)) === nodes.find((child) => !isBlank(child)) ? bulletOf(item, this.fonts) : { bullet: null, bulletRoom: 0 };
    const add = (rows: Block["rows"], first: boolean) => {
      if (rows.length) space.items.push(frameOf([{ node, rows, ...(first ? mark : { bullet: null, bulletRoom: 0 }), level: 0, step: null }], this.texts, this.fonts, inner(node)));
    };
    if (!nodes.some(holdsSpecial)) {
      const rows = rowsOf(nodes);
      if (!uneven(rows, alignOf(styleOf(node)))) return add(rows, true);
      return rows.forEach((row, index) => add([{ ...row, hard: true }], !index));
    }
    let text: Node[] = [];
    let first = true;
    const end = () => { for (const row of rowsOf(text)) { add([{ ...row, hard: true }], first); first = false; } text = []; };
    const walk = async (child: Node): Promise<void> => {
      if (!isElement(child) || !holdsSpecial(child)) { text.push(child); return; }
      if (!special(child)) { for (const part of childrenOf(child)) await walk(part); return; }
      end();
      await this.visit(child, space);
    };
    for (const child of nodes) await walk(child);
    end();
  }

  private async media(node: HTMLElement, style: CSSStyleDeclaration, opacity: number, space: Space, alone: boolean) {
    const outer = rectOf(node);
    const side = (name: string) => (parseFloat(style.getPropertyValue(`padding-${name}`)) || 0) + (parseFloat(style.getPropertyValue(`border-${name}-width`)) || 0);
    const [left, top, right, bottom] = [side("left"), side("top"), side("right"), side("bottom")];
    const box: Rect = { x: outer.x + left, y: outer.y + top, w: outer.w - left - right, h: outer.h - top - bottom };
    if (box.w < 0.5 || box.h < 0.5) return;
    if (node.tagName.toLowerCase() === "svg") return this.drawing(node as unknown as SVGSVGElement, box, opacity, space);
    const image = node.tagName === "IMG" ? node as HTMLImageElement : null;
    const source = image ? image.src : node.getAttribute("poster") ?? "";
    if (image && !(source && image.naturalWidth)) return;
    if (!image && !source.startsWith("data:")) { space.items.push(shape(box, { fill: { kind: "solid", color: { r: 0, g: 0, b: 0, a: opacity } } }, "Film")); return; }
    const poster = image ? null : new Image();
    if (poster) { poster.src = source; await poster.decode().catch(() => undefined); }
    const seenAs = image ?? poster!;
    const natural = { w: seenAs.naturalWidth || box.w, h: seenAs.naturalHeight || box.h };
    const readable = READ_BY_OFFICE.test(source);
    const vector = /^data:image\/svg/i.test(source);
    const data = readable ? source : await png(source, vector ? box.w : natural.w, vector ? box.h : natural.h, vector ? 3 : 1);
    if (!data) return;
    const fit = fitted(box, natural, style.objectFit, style.objectPosition);
    const radii = radiiOf(style, outer);
    const cut = through(fit.rect, left || top ? SQUARE : radii, space.clip);
    if (!cut.rect.w || !cut.rect.h) return;
    const seen = [1 - fit.crop[0] - fit.crop[2], 1 - fit.crop[1] - fit.crop[3]];
    const crop = fit.crop.map((part, index) => part + cut.crop[index]! * seen[index % 2]!) as [number, number, number, number];
    const shadow = alone ? shadowOf(style.boxShadow) : null;
    space.items.push(picture(cut.rect, data, { crop, radii: cut.radii, opacity, alt: image?.alt ?? node.getAttribute("aria-label") ?? "", plays: image ? null : playsOf(node), shadow: shadow && { ...shadow, color: faded(shadow.color, opacity) } }));
  }

  private async drawing(node: SVGSVGElement, box: Rect, opacity: number, space: Space) {
    const alt = node.getAttribute("aria-label") ?? node.querySelector("title")?.textContent ?? "";
    const steps = [...node.querySelectorAll("[data-step]")];
    const parts: { only: Element | null; hidden: Element[] }[] = [{ only: null, hidden: steps }, ...steps.map((only) => ({ only, hidden: steps.filter((one) => one !== only && !one.contains(only)) }))];
    for (const { only, hidden } of parts) {
      const svg = svgText(node, box, only, hidden);
      const data = await svgPicture(svg, box);
      if (data) space.items.push({ ...picture(box, data, { svg: simple(node) ? svg : null, opacity, alt: only ? "" : alt }), step: only && stepOf(only) });
    }
  }
}

const playsOf = (media: Element): FilmOn | null => {
  const film = films.get(media);
  const step = media.closest("[data-step]");
  return film && playsInOffice(film) ? { film, order: step ? stepOf(step)!.order : 0, loud: !film.video || media.hasAttribute("data-sound"), again: media.hasAttribute("loop") } : null;
};

const isBlank = (node: Node) => node.nodeType === 3 && !node.nodeValue!.trim();

const inner = (node: Element): Rect => {
  const rect = rectOf(node);
  const style = styleOf(node);
  const [left, right] = [parseFloat(style.paddingLeft) || 0, parseFloat(style.paddingRight) || 0];
  return { ...rect, x: rect.x + left, w: rect.w - left - right };
};

/** Reads the parts of a drawn slide as shapes, text and pictures. */
export const measured = (slide: HTMLElement, notes: string[]) => new Measure(slide, notes).all();
