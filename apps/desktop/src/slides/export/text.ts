import { CLEAR, colorOf, faded, fadedFill, gradientOf, shadowOf } from "./css";
import type { Fonts } from "./fonts";
import { SQUARE, placed, type Body, type Box, type Bullet, type Entrance, type Fill, type Paragraph, type Rect, type Run } from "./model";

/** Words as the browser broke them into lines. */
interface Piece { text: string; from: Element; left: number; right: number; top: number; bottom: number; space: Element | null }
interface Row { pieces: Piece[]; left: number; right: number; top: number; bottom: number; /** Ended by the author, not by the edge. */ hard: boolean }

const view = (node: Element) => node.ownerDocument.defaultView!;
export const styleOf = (node: Element) => view(node).getComputedStyle(node);
const isText = (node: Node): node is Text => node.nodeType === 3;
export const isElement = (node: Node): node is HTMLElement => node.nodeType === 1;

/** The text in `nodes`, line by line. */
export function rowsOf(nodes: Node[]): Row[] {
  const rows: Row[] = [];
  let row: Row | null = null;
  let space: Element | null = null;
  const add = (text: string, from: Element, rect: DOMRect) => {
    const overlap = row && Math.min(row.bottom, rect.bottom) - Math.max(row.top, rect.top);
    const same = row && !row.hard && overlap! >= Math.min(rect.height, row.bottom - row.top) * 0.5;
    if (!row || !same) {
      row = { pieces: [], left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, hard: false };
      rows.push(row);
    }
    const starts = row.pieces.length === 0;
    row.pieces.push({ text, from, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, space: starts ? null : space });
    if (starts && space && rows.length > 1) row.pieces[0]!.space = space;
    row.left = Math.min(row.left, rect.left);
    row.right = Math.max(row.right, rect.right);
    row.top = Math.min(row.top, rect.top);
    row.bottom = Math.max(row.bottom, rect.bottom);
    space = null;
  };
  const end = (height: number) => {
    space = null;
    if (row && !row.hard) { row.hard = true; return; }
    const top = row?.bottom ?? 0;
    row = { pieces: [], left: row?.left ?? 0, right: row?.left ?? 0, top, bottom: top + height, hard: true };
    rows.push(row);
  };
  const read = (node: Text) => {
    const from = node.parentElement!;
    const style = styleOf(from);
    if (style.visibility === "hidden") return;
    const kept = /pre|break-spaces/.test(style.whiteSpaceCollapse || style.whiteSpace) && style.whiteSpace !== "pre-line";
    const lines = kept || style.whiteSpace === "pre-line" || style.whiteSpaceCollapse === "preserve-breaks";
    const range = node.ownerDocument.createRange();
    for (const match of node.data.matchAll(kept ? /\n|[^\n]+/g : /\n|[ \t\r\f]+|[^ \t\r\f\n]+/g)) {
      const word = match[0];
      range.setStart(node, match.index);
      range.setEnd(node, match.index + word.length);
      if (word === "\n" && lines) { end(parseFloat(style.fontSize) * 1.2); continue; }
      if (!kept && !word.replace(/[ \t\r\f\n]+/g, "")) { space ??= from; continue; }
      const rects = [...range.getClientRects()].filter(({ width, height }) => width && height);
      if (!rects.length) continue;
      if (rects.every(({ top }) => Math.abs(top - rects[0]!.top) < 2)) { add(word, from, range.getBoundingClientRect()); continue; }
      // The word itself is broken, as in Japanese or at a hyphen.
      const start = range.startOffset;
      let part = "";
      let box: DOMRect | null = null;
      for (let at = 0; at < word.length;) {
        const char = String.fromCodePoint(word.codePointAt(at)!);
        range.setStart(node, start + at);
        range.setEnd(node, start + at + char.length);
        const rect = range.getBoundingClientRect();
        if (box && Math.abs(rect.top - box.top) > rect.height / 2) { add(part, from, box); part = ""; box = null; }
        const left: DOMRect = box ?? rect;
        box = new DOMRect(left.left, left.top, Math.max(rect.right, left.right) - left.left, left.height);
        part += char;
        at += char.length;
      }
      if (box) add(part, from, box);
    }
  };
  const visit = (node: Node) => {
    if (isText(node)) read(node);
    else if (isElement(node) && node.tagName === "BR") end(parseFloat(styleOf(node).fontSize) * 1.2);
    else if (isElement(node) && styleOf(node).display !== "none") node.childNodes.forEach(visit);
  };
  nodes.forEach(visit);
  // A break after the last words adds no line.
  while (rows.length && !rows.at(-1)!.pieces.length) rows.pop();
  return rows;
}

/** Lines in columns, or beside something they flow around, do not make one frame. */
export const uneven = (rows: Row[], align: Paragraph["align"]) => rows.some((row, index) => index > 0
  && (row.top < rows[index - 1]!.top || (index > 1 && (align === "l" || align === "just") && row.pieces.length > 0 && Math.abs(row.left - rows[1]!.left) > 2)
    || (index === 1 && align === "l" && row.pieces.length > 0 && row.left < rows[0]!.left - 2 && rows.length < 3)));

const ALIGN: Record<string, Paragraph["align"]> = { center: "ctr", "-webkit-center": "ctr", right: "r", "-webkit-right": "r", justify: "just" };

export function alignOf(style: CSSStyleDeclaration): Paragraph["align"] {
  const rtl = style.direction === "rtl";
  if (style.textAlign === "start") return rtl ? "r" : "l";
  if (style.textAlign === "end") return rtl ? "l" : "r";
  return ALIGN[style.textAlign] ?? "l";
}

export class Texts {
  private looks = new Map<Element, Omit<Run, "text">>();
  constructor(private fonts: Fonts, private opacity: (node: Element) => number) {}

  /** How the text directly in `from` looks. `block` is where its lines are laid out. */
  look(from: Element, block: Element): Omit<Run, "text"> {
    const before = this.looks.get(from);
    if (before) return before;
    const style = styleOf(from);
    const opacity = this.opacity(from);
    let fill: Fill = { kind: "solid", color: faded(colorOf(style.webkitTextFillColor || style.color), opacity) };
    const lines = new Set<string>();
    let mark = CLEAR;
    let raise = 0;
    let size = parseFloat(style.fontSize);
    for (let node: Element | null = from; node; node = node.parentElement) {
      const at = styleOf(node);
      const inside = node !== block && block.contains(node);
      at.textDecorationLine.split(" ").forEach((line) => lines.add(line));
      if (at.webkitBackgroundClip === "text" || at.backgroundClip === "text") {
        const gradient = gradientOf(at.backgroundImage, { w: node.getBoundingClientRect().width, h: node.getBoundingClientRect().height });
        if (gradient) fill = fadedFill(gradient, opacity);
        else if (colorOf(at.backgroundColor).a) fill = { kind: "solid", color: faded(colorOf(at.backgroundColor), opacity) };
      } else if (inside && !mark.a) mark = faded(colorOf(at.backgroundColor), opacity);
      if (inside && !raise && /^(sub|super)$/.test(at.verticalAlign)) {
        raise = at.verticalAlign === "sub" ? -0.25 : 0.3;
        // PowerPoint makes raised text smaller by itself.
        size = parseFloat(styleOf(node.parentElement!).fontSize);
      }
      if (!inside) break;
    }
    const address = from.closest("a[href]")?.getAttribute("href") ?? "";
    const look = {
      font: this.fonts.of(style).name, size, bold: this.fonts.bold(style), italic: style.fontStyle !== "normal",
      underline: lines.has("underline"), strike: lines.has("line-through"), fill,
      spacing: parseFloat(style.letterSpacing) || 0, raise, mark: mark.a ? mark : null,
      caps: style.textTransform === "uppercase" ? "all" as const : style.fontVariantCaps === "small-caps" ? "small" as const : "none" as const,
      link: /^(https?|mailto):/i.test(address) ? address : null, shadow: shadowOf(style.textShadow),
    };
    this.looks.set(from, look);
    return look;
  }

  runs(rows: Row[], block: Element, hard: boolean): (Run | null)[] {
    const runs: (Run | null)[] = [];
    const add = (text: string, from: Element) => {
      const look = this.look(from, block);
      const { textTransform: transform, tabSize } = styleOf(from);
      // PowerPoint has tab stops of its own.
      if (text.includes("\t")) text = text.replaceAll("\t", " ".repeat(Number(tabSize) || 8));
      const written = transform === "lowercase" ? text.toLowerCase() : transform === "capitalize" ? text.replace(/(^|\s)(\p{L})/gu, (all) => all.toUpperCase()) : text;
      const last = runs.at(-1);
      if (last && JSON.stringify({ ...last, text: "" }) === JSON.stringify({ text: "", ...look })) last.text += written;
      else runs.push({ text: written, ...look });
    };
    rows.forEach((row, index) => {
      if (index && (rows[index - 1]!.hard || hard)) runs.push(null);
      row.pieces.forEach((piece, at) => {
        if (piece.space && (at || (index && !rows[index - 1]!.hard && !hard))) add(" ", piece.space);
        add(piece.text, piece.from);
      });
    });
    return runs;
  }
}

/** A paragraph with where it stands on the slide. */
export interface Block { node: Element; rows: Row[]; bullet: Bullet | null; bulletRoom: number; level: number; step: Entrance | null }

/** The room between the widest line and the point where a word would move up from the next one. */
function widths(rows: Row[], fonts: Fonts) {
  let low = 0;
  let high = Infinity;
  rows.forEach((row, index) => {
    const width = row.right - row.left;
    low = Math.max(low, width);
    const next = rows[index + 1];
    if (row.hard || !next?.pieces[0]) return;
    const word = next.pieces[0];
    // Without a space before it, as in Japanese, even one letter could move up.
    const first = word.space ? word.text.split(" ")[0]! : String.fromCodePoint(word.text.codePointAt(0)!);
    const own = word.right - word.left;
    const size = first === word.text ? own : fonts.measure(first, styleOf(word.from));
    high = Math.min(high, width + size + (word.space ? fonts.measure(" ", styleOf(word.space)) : 0));
  });
  return { low, high };
}

/** One text frame that holds the paragraphs where the browser put them. */
export function frameOf(blocks: Block[], texts: Texts, fonts: Fonts, room: Rect): Box {
  const aligns = blocks.map(({ node }) => alignOf(styleOf(node)));
  const align = aligns[0]!;
  const edges = blocks.map(({ rows }) => ({ left: Math.min(...rows.map(({ left }) => left)), right: Math.max(...rows.map(({ right }) => right)) }));
  const x = Math.min(...edges.map(({ left }, index) => left - blocks[index]!.bulletRoom));
  const end = Math.max(...edges.map(({ right }) => right));
  let low = 0;
  let high = Infinity;
  blocks.forEach(({ rows }, index) => {
    const own = widths(rows, fonts);
    const margin = align === "l" ? edges[index]!.left - x : 0;
    low = Math.max(low, own.low + margin);
    high = Math.min(high, own.high + margin);
  });
  const soft = high < Infinity;
  // Other programs measure text a little differently, so the edge stands as far from both as it can.
  const hard = soft && align !== "just" && high - low < low * 0.006;
  // Lines that end by themselves get the room of their block, so that more words go on inside it.
  const across = align === "l" ? room.x + room.w - x : room.w;
  const roomy = !soft && across > low * 1.04 + 2 && x > room.x - 1 && end < room.x + room.w + 1;
  const wrap = align === "just" || roomy || (soft && !hard);
  const width = align === "just" ? Math.max(low, room.w) : roomy ? across : soft && !hard ? low + (high - low) / 2 : low;
  const left = align === "ctr" ? roomy ? room.x : (x + end - width) / 2 : align === "r" ? roomy ? room.x : end - width : x;

  const paragraphs: Paragraph[] = [];
  let top = 0;
  let bottom = 0;
  blocks.forEach((block, index) => {
    const { node, rows, bullet, step, level } = block;
    const style = styleOf(node);
    const first = rows[0]!;
    const tallest = first.pieces.reduce<Element>((best, { from }) => parseFloat(styleOf(from).fontSize) > parseFloat(styleOf(best).fontSize) ? from : best, first.pieces[0]?.from ?? node);
    const size = parseFloat(styleOf(tallest).fontSize);
    const font = fonts.of(styleOf(tallest));
    const natural = font.height * size;
    const asked = rows.length > 1 ? (rows.at(-1)!.top - first.top) / (rows.length - 1) : parseFloat(style.lineHeight) || natural;
    let spacing = rows.length > 1 || blocks.length > 1 ? Math.max(0.5, asked / natural) : 1;
    // PowerPoint puts what a line height adds above each line, also the first.
    let extra = (spacing - 1) * natural;
    let before = 0;
    if (index === 0) top = first.top - extra;
    else {
      const gap = first.top - bottom - Math.max(0, font.height - font.ascent - font.descent) * size;
      before = gap - extra;
      if (before < 0) {
        spacing = Math.max(0.5, 1 + gap / natural);
        extra = (spacing - 1) * natural;
        before = Math.max(0, gap - extra);
      }
    }
    bottom = rows.at(-1)!.bottom;
    const margin = align === "l" ? edges[index]!.left - left : 0;
    paragraphs.push({
      runs: texts.runs(rows, node, hard), align: aligns[index]!, rtl: style.direction === "rtl", level, bullet, step, spacing, before,
      margin: Math.max(0, margin), indent: bullet && bullet.kind !== "none" ? -Math.min(block.bulletRoom, Math.max(0, margin)) : wrap ? parseFloat(style.textIndent) || 0 : 0,
    });
  });
  const body: Body = { paragraphs, insets: [0, 0, 0, 0], wrap, needs: soft || align === "just" ? null : low * 1.04 + 2, anchor: "t" };
  return { ...placed({ x: left, y: top, w: width, h: bottom - top }, "Text"), kind: "box", fill: null, line: null, radii: SQUARE, shadow: null, body };
}
