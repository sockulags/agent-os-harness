import { PLACE } from "./deck";
import { moved, resized, targets, type Box, type Guide, type Lines, type Pull } from "./geometry";
import type { Styles } from "./source";

const XHTML = "http://www.w3.org/1999/xhtml";
const PICTURES = new Set(["IMG", "VIDEO", "svg"]);
const REPLACED = new Set(["IMG", "VIDEO", "CANVAS", "svg"]);
const TABLE = new Set(["TD", "TH", "TR", "TBODY", "THEAD", "TFOOT", "COL", "COLGROUP", "CAPTION"]);

type Shown = HTMLElement | SVGElement;
const isShown = (node: Element): node is Shown => "style" in node;
const look = (node: Element) => node.ownerDocument.defaultView!.getComputedStyle(node);
/** A part inside an SVG drawing, which has no box of its own. */
const isDrawn = (node: Element) => node.namespaceURI !== XHTML && node.tagName !== "svg";
export const isPicture = (node: Element) => PICTURES.has(node.tagName);

export const boxOf = (node: Element): Box => {
  const { left, top, width, height } = node.getBoundingClientRect();
  return { x: left, y: top, width, height };
};

/** What moves when `node` is pulled. A word in a line cannot leave it, so its paragraph moves. */
export function carrier(node: Element, slide: Element): Shown | null {
  let found: Element | null = node;
  while (found && found !== slide && !REPLACED.has(found.tagName) && !isDrawn(found) && ["inline", "contents"].includes(look(found).display)) found = found.parentElement;
  return found && found !== slide && slide.contains(found) && found.hasAttribute(PLACE) && isShown(found) ? found : null;
}

/** Turned and scaled things have no plain sides to pull, and a table sizes its own cells. */
export function canResize(node: Element) {
  if (isDrawn(node) || TABLE.has(node.tagName)) return false;
  const { transform, rotate, scale } = look(node);
  return (!transform || transform === "none" || /^matrix\(1, 0, 0, 1,/.test(transform)) && (!rotate || rotate === "none") && (!scale || scale === "none");
}

/** How large the things in `node`'s parent are drawn. */
function unitOf(node: Shown): { x: number; y: number } {
  const parent = node.parentElement;
  if (isDrawn(node)) {
    const on = (parent as unknown as SVGGraphicsElement).getScreenCTM?.();
    return { x: on?.a || 1, y: on?.d || 1 };
  }
  const { width, height } = parent!.getBoundingClientRect();
  const { offsetWidth, offsetHeight } = parent as HTMLElement;
  return { x: width && offsetWidth ? width / offsetWidth : 1, y: height && offsetHeight ? height / offsetHeight : 1 };
}

const number = (text: string) => parseFloat(text) || 0;
const MANY = 300;
const SLACK = 6;

export function marginsOf(slide: Element) {
  const { paddingLeft, paddingRight, paddingTop, paddingBottom } = look(slide);
  return { left: number(paddingLeft), right: number(paddingRight), top: number(paddingTop), bottom: number(paddingBottom) };
}

function around(node: Element, slide: Element): Lines {
  const others: Box[] = [];
  for (const other of slide.querySelectorAll(`[${PLACE}]`)) {
    if (others.length === MANY) break;
    if (isDrawn(other) || other.contains(node) || node.contains(other) || look(other).display === "inline" && !REPLACED.has(other.tagName)) continue;
    const box = boxOf(other);
    if (box.width > 2 && box.height > 2) others.push(box);
  }
  return targets(marginsOf(slide), others);
}

/** Room that is taken: words where they stand, and pictures. */
export function taken(slide: Element): Box[] {
  const page = slide.ownerDocument;
  const boxes: Box[] = [];
  for (const node of slide.querySelectorAll("img, svg, video, table, canvas, [data-squad-sound]")) boxes.push(boxOf(node));
  const walk = page.createTreeWalker(slide, 4);
  const range = page.createRange();
  while (walk.nextNode()) {
    if (!walk.currentNode.nodeValue?.trim()) continue;
    range.selectNodeContents(walk.currentNode);
    const { left, top, width, height } = range.getBoundingClientRect();
    boxes.push({ x: left, y: top, width, height });
  }
  return boxes.filter(({ width, height }) => width > 0 && height > 0);
}

/**
 * Moves or sizes one element in the drawn slide, and knows which of its styles say so. Things in
 * the flow move by `translate`, so that nothing beside them shifts.
 */
export class Hold {
  readonly start: Box;
  private before: string | null;
  private styles = new Map<string, string>();
  private unit: { x: number; y: number };
  private lines: Lines;
  private placed: "place" | "translate" = "translate";
  private base = { x: 0, y: 0 };
  /** Where `translate` stands without the element's own style. */
  private plain = { x: 0, y: 0 };

  constructor(readonly node: Shown, slide: Element) {
    this.before = node.getAttribute("style");
    this.start = boxOf(node);
    this.unit = unitOf(node);
    this.lines = around(node, slide);
    const own = node.style.getPropertyValue("translate");
    const { position, left, top } = look(node);
    if (!own && !isDrawn(node) && ["absolute", "fixed"].includes(position)) {
      this.placed = "place";
      this.base = { x: number(left), y: number(top) };
      this.put(this.start.x + 8 * this.unit.x, this.start.y + 8 * this.unit.y);
      const box = boxOf(node);
      this.restore();
      const near = (a: number, b: number) => Math.abs(a - b) < 1.5;
      if (near(box.x, this.start.x + 8 * this.unit.x) && near(box.y, this.start.y + 8 * this.unit.y) && near(box.width, this.start.width) && near(box.height, this.start.height)) return;
      // Held at its right or bottom side, so a new left or top would stretch it.
      this.placed = "translate";
    }
    node.style.setProperty("translate", "none", "important");
    const bare = boxOf(node);
    this.base = { x: (this.start.x - bare.x) / this.unit.x, y: (this.start.y - bare.y) / this.unit.y };
    node.style.removeProperty("translate");
    const plain = boxOf(node);
    this.plain = { x: (plain.x - bare.x) / this.unit.x, y: (plain.y - bare.y) / this.unit.y };
    this.restore();
  }

  private restore() {
    if (this.before === null) this.node.removeAttribute("style");
    else this.node.setAttribute("style", this.before);
    this.styles.clear();
  }

  private set(name: string, value: string) {
    this.styles.set(name, value);
    this.node.style.setProperty(name, value, this.node.style.getPropertyPriority(name));
  }

  private put(x: number, y: number, from: Box = this.start) {
    const left = Math.round(this.base.x + (x - from.x) / this.unit.x);
    const top = Math.round(this.base.y + (y - from.y) / this.unit.y);
    const same = (a: number, b: number) => Math.abs(a - b) < 0.75;
    if (this.placed === "place") {
      if (!same(left, this.base.x)) this.set("left", `${left}px`);
      if (!same(top, this.base.y)) this.set("top", `${top}px`);
    } else if (!same(left, this.base.x) || !same(top, this.base.y)) this.set("translate", `${left}px ${top}px`);
  }

  private snapping(free: boolean) { return free ? null : this.lines; }

  move(dx: number, dy: number, free: boolean, limit = 0): Guide[] {
    this.restore();
    const { box, guides } = moved(this.start, dx, dy, this.snapping(free), limit);
    this.put(box.x, box.y);
    return guides;
  }

  /** Makes one side as long as wanted, also where the design holds it back. */
  private stretch(name: "width" | "height", wanted: number) {
    const { node } = this;
    const wide = name === "width";
    const size = () => boxOf(node)[name];
    if (Math.abs(size() - wanted) < 0.75) return;
    const style = look(node);
    const sides = wide ? ["Left", "Right"] : ["Top", "Bottom"];
    const frame = style.boxSizing === "border-box" ? 0
      : sides.reduce((sum, side) => sum + number(style.getPropertyValue(`padding-${side.toLowerCase()}`)) + number(style.getPropertyValue(`border-${side.toLowerCase()}-width`)), 0);
    this.set(name, `${Math.max(0, Math.round(wanted / (wide ? this.unit.x : this.unit.y) - frame))}px`);
    const off = () => size() - wanted;
    if (off() < -1 && !["none", ""].includes(style.getPropertyValue(`max-${name}`))) this.set(`max-${name}`, "none");
    if (off() > 1 && !["auto", "0px", ""].includes(style.getPropertyValue(`min-${name}`))) this.set(`min-${name}`, "0");
    if (Math.abs(off()) > 1 && node.parentElement && look(node.parentElement).display.endsWith("flex")) this.set("flex", "none");
  }

  resize(pull: Pull, dx: number, dy: number, shift: boolean, free: boolean, limit = 0): Guide[] {
    this.restore();
    const picture = isPicture(this.node);
    const ratio = Boolean(pull.x && pull.y) && picture !== shift;
    const { box, guides } = resized(this.start, pull, dx, dy, ratio, this.snapping(free), limit);
    if (pull.x) this.stretch("width", box.width);
    // A sideways pull at the corner of some words is not a wish for a fixed height.
    if (pull.y && (picture || Math.abs(box.height - this.start.height) > SLACK)) {
      const enough = boxOf(this.node).height;
      if (picture || box.height > enough + 1 || !this.words(box.height)) this.stretch("height", box.height);
    }
    const now = boxOf(this.node);
    this.put(this.start.x + (pull.x < 0 ? this.start.x + this.start.width - now.width - now.x : this.start.x - now.x),
      this.start.y + (pull.y < 0 ? this.start.y + this.start.height - now.height - now.y : this.start.y - now.y));
    return guides;
  }

  /** Whether words would run out of a box this high. */
  private words(height: number) {
    const { node } = this;
    if (!node.textContent?.trim()) return false;
    const own = node.style.getPropertyValue("height");
    node.style.setProperty("height", "auto", "important");
    const needed = boxOf(node).height;
    if (own) node.style.setProperty("height", own);
    else node.style.removeProperty("height");
    return needed > height + 1;
  }

  /** What to write in the element's own style, and null when it is where it was. */
  get changes(): Styles | null {
    if (!this.styles.size) return null;
    const changes: Styles = Object.fromEntries(this.styles);
    // Back where it stood from the start: then it needs no word about it.
    if (changes.translate === `${Math.round(this.plain.x)}px ${Math.round(this.plain.y)}px`) changes.translate = null;
    return changes;
  }

  cancel() { this.restore(); }
}

/** Puts it over or under everything on the slide. The second part is for the slide itself. */
export function layered(node: Shown, slide: Element, front: boolean): { own: Styles; slide: Styles } {
  const level = (one: Element) => Number.parseInt(look(one).zIndex) || 0;
  const others = [...slide.querySelectorAll(`[${PLACE}]`)].filter((one) => one !== node && !node.contains(one)).map(level);
  const { position } = look(node);
  const parent = node.parentElement ? look(node.parentElement).display : "";
  const own: Styles = { "z-index": String(front ? Math.max(0, ...others) + 1 : Math.min(0, ...others) - 1) };
  if (position === "static" && !/flex|grid/.test(parent)) own.position = "relative";
  // Below zero is behind the slide's own background, unless the slide holds its layers together.
  const { zIndex, isolation, position: held } = look(slide);
  const holds = isolation === "isolate" || (zIndex !== "auto" && held !== "static");
  return { own, slide: !front && !holds ? { isolation: "isolate" } : {} };
}
