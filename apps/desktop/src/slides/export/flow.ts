import { colorOf } from "./css";
import type { Fonts } from "./fonts";
import type { Bullet, Entrance } from "./model";
import { isElement, rowsOf, styleOf, type Block } from "./text";

/** Tells running text from things with a place of their own. */
const REPLACED = /^(img|svg|video|canvas|input|textarea|select|button|progress|meter|math|audio|object)$/i;
const clear = (value: string) => value === "none" || !value;

export const stepOf = (node: Element): Entrance | null => node.hasAttribute("data-step")
  ? { order: Number(node.getAttribute("data-step")) || 1, enter: node.getAttribute("data-enter") ?? "fade" } : null;

const bare = (style: CSSStyleDeclaration) => !colorOf(style.backgroundColor).a && clear(style.backgroundImage) && clear(style.boxShadow)
  && ["Top", "Right", "Bottom", "Left"].every((side) => !parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)));
const still = (style: CSSStyleDeclaration) => clear(style.transform) && clear(style.translate) && clear(style.rotate) && clear(style.scale) && clear(style.filter)
  && clear(style.clipPath) && style.mixBlendMode === "normal";
const offsets = ({ position, left, top }: CSSStyleDeclaration) => position !== "static" && (position !== "relative" || Boolean(parseFloat(left)) || Boolean(parseFloat(top)));

/** An element in a line of text that needs more than letters to draw. */
export function special(node: Element): boolean {
  const style = styleOf(node);
  if (style.display === "none" || node.tagName === "BR" || node.tagName === "WBR") return false;
  if (REPLACED.test(node.tagName) || style.display !== "inline" || node.hasAttribute("data-step") || node.hasAttribute("data-morph") || !still(style) || offsets(style)) return true;
  if (style.backgroundClip === "text") return false;
  const padded = parseFloat(style.paddingLeft) || parseFloat(style.paddingRight) || parseFloat(style.marginLeft) || parseFloat(style.marginRight);
  // A plain background becomes a highlight.
  return Boolean(padded) || !clear(style.backgroundImage) || !bare(style) && !(colorOf(style.backgroundColor).a && ["top", "right", "bottom", "left"].every((side) => !parseFloat(style.getPropertyValue(`border-${side}-width`))));
}
export const holdsSpecial = (node: Node): boolean => isElement(node) && (special(node) || [...node.children].some(holdsSpecial));

/** Stands in a line: text, or an element that takes part in one. */
export function inLine(node: Node): boolean {
  if (node.nodeType === 3) return true;
  if (!isElement(node)) return false;
  const { display, float, position } = styleOf(node);
  return (display.startsWith("inline") || display === "ruby") && float === "none" && position !== "absolute" && position !== "fixed" && (display !== "inline" || [...node.children].every((child) => styleOf(child).display === "none" || inLine(child)));
}
const shown = (node: Node) => !isElement(node) || styleOf(node).display !== "none";
const blank = (node: Node) => node.nodeType === 3 && !node.nodeValue!.trim();

export const childrenOf = (node: Element) => [...node.childNodes].filter((child) => (child.nodeType === 3 || isElement(child)) && shown(child));

/** An element that holds nothing but running text and shows nothing of its own. */
export function plain(node: Element): boolean {
  const style = styleOf(node);
  const content = childrenOf(node);
  return bare(style) && still(style) && !offsets(style) && style.opacity === "1" && style.visibility === "visible" && !node.hasAttribute("data-morph")
    && style.columnCount === "auto" && content.some((child) => !blank(child)) && content.every((child) => inLine(child) && !holdsSpecial(child));
}

const SCHEMES: Record<string, string> = { "lower-alpha": "alphaLcPeriod", "lower-latin": "alphaLcPeriod", "upper-alpha": "alphaUcPeriod", "upper-latin": "alphaUcPeriod", "lower-roman": "romanLcPeriod", "upper-roman": "romanUcPeriod" };
const CHARS: Record<string, string> = { disc: "•", circle: "○", square: "▪" };

export function bulletOf(item: Element, fonts: Fonts, first?: number): { bullet: Bullet | null; bulletRoom: number } {
  const style = styleOf(item);
  if (style.display !== "list-item") return { bullet: null, bulletRoom: 0 };
  const type = style.listStyleType;
  const color = colorOf(item.ownerDocument.defaultView!.getComputedStyle(item, "::marker").color || style.color);
  const none: Bullet = { kind: "none", char: "", start: 1, color, font: null };
  if (type === "none") return { bullet: none, bulletRoom: 0 };
  const size = parseFloat(style.fontSize);
  const char = CHARS[type] ?? (/^["']/.test(type) ? type.slice(1, -1).trim() : "");
  if (char) return { bullet: { ...none, kind: "char", char, font: CHARS[type] ? "Arial" : null }, bulletRoom: CHARS[type] ? size * 0.85 : fonts.measure(type.slice(1, -1), style) };
  const list = item.closest("ol, ul");
  let number = list?.tagName === "OL" ? (list as HTMLOListElement).start : 1;
  for (const other of list?.children ?? []) {
    if (other === item) break;
    if (other.tagName === "LI") number++;
  }
  return { bullet: { ...none, kind: "number", char: SCHEMES[type] ?? "arabicPeriod", start: first ?? number }, bulletRoom: fonts.measure(`${number}. `, style) };
}

/** The item whose mark stands before the text in `node`. */
export function itemOf(node: Element): Element | null {
  let at: Element = node;
  while (styleOf(at).display !== "list-item") {
    const parent: Element | null = at.parentElement;
    if (!parent || childrenOf(parent).find((child) => !blank(child)) !== at) return null;
    at = parent;
  }
  return at;
}

/** A list as paragraphs of one text, or null when its items are more than text under each other. */
export function listOf(list: Element, fonts: Fonts, level = 0): Block[] | null {
  const blocks: Block[] = [];
  const first = list.tagName === "OL" ? (list as HTMLOListElement).start : 1;
  for (const item of childrenOf(list)) {
    if (blank(item)) continue;
    if (!isElement(item)) return null;
    const content = childrenOf(item).filter((child) => !blank(child));
    const inner = content.at(-1) && isElement(content.at(-1)!) && /^(UL|OL)$/.test((content.at(-1) as Element).tagName) ? content.pop() as Element : null;
    const style = styleOf(item);
    if (!bare(style) || !still(style) || offsets(style) || style.opacity !== "1" || style.visibility !== "visible" || item.hasAttribute("data-morph") || !content.length) return null;
    const only = content.length === 1 && isElement(content[0]!) && !inLine(content[0]!) ? content[0] : null;
    if (only ? !plain(only) || only.hasAttribute("data-step") : !content.every((child) => inLine(child) && !holdsSpecial(child))) return null;
    const rows = rowsOf(only ? [only] : inner ? childrenOf(item).filter((child) => child !== inner) : childrenOf(item));
    if (!rows.length) return null;
    const step = stepOf(item);
    blocks.push({ node: only ?? item, rows, ...bulletOf(item, fonts, first), level, step });
    if (!inner) continue;
    if (!bare(styleOf(inner)) || !still(styleOf(inner)) || inner.hasAttribute("data-morph") || inner.hasAttribute("data-step")) return null;
    const nested = listOf(inner, fonts, level + 1);
    if (!nested) return null;
    blocks.push(...nested.map((block) => ({ ...block, step: block.step ?? step })));
  }
  return blocks.length && under(blocks) ? blocks : null;
}

/** The blocks stand under each other, at the same edge on each level. */
export function under(blocks: Block[]): boolean {
  const edges = new Map<number, number>();
  return blocks.every(({ rows, level, node }, index) => {
    const style = styleOf(node);
    if (style.textAlign !== styleOf(blocks[0]!.node).textAlign) return false;
    if (index && rows[0]!.top < blocks[index - 1]!.rows.at(-1)!.bottom - 4) return false;
    if (!/^(start|left|justify)$/.test(style.textAlign)) return true;
    const left = Math.min(...rows.map((row) => row.left));
    const edge = edges.get(level) ?? left;
    edges.set(level, edge);
    return Math.abs(edge - left) < 2;
  });
}
