import { colorIn, css, readColor } from "./color";
import type { Where } from "./fill";
import { fontCss, fontName, isSymbols, lineOf, symbols } from "./font";
import { px, quoted, short, type Css } from "./html";
import { flag, kid, kids, num, text } from "./xml";

type Space = { part: number } | { points: number };
export interface Bullet { kind: "none" | "char" | "auto"; char?: string; type?: string; start?: number }
/** What a paragraph and its letters look like. Sizes are in points, places in EMU. */
export interface Props {
  align?: string; left?: number; indent?: number; line?: Space; before?: Space; after?: Space;
  bullet?: Bullet; bulletColor?: string; bulletSize?: Space; bulletFont?: string; tab?: number;
  size?: number; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; color?: string; font?: string;
  caps?: string; spacing?: number; raise?: number; highlight?: string; rtl?: boolean;
}

const space = (node: Element | null): Space | undefined => {
  const part = num(kid(node, "spcPct"), "val");
  const points = num(kid(node, "spcPts"), "val");
  return part !== null ? { part: part / 100000 } : points !== null ? { points: points / 100 } : undefined;
};
/** Only what is stated counts, so that the rest still comes from what lies below. */
function stated(props: Props): Props {
  return Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined && value !== null)) as Props;
}

export function readParagraph(node: Element | null, where: Where): Props {
  if (!node) return {};
  const char = text(kid(node, "buChar"), "char");
  const auto = kid(node, "buAutoNum");
  const bullet: Bullet | undefined = kid(node, "buNone") ? { kind: "none" } : char !== null ? { kind: "char", char }
    : auto ? { kind: "auto", type: text(auto, "type") ?? "arabicPeriod", start: num(auto, "startAt") ?? 1 } : kid(node, "buBlip") ? { kind: "char", char: "•" } : undefined;
  const color = colorIn(kid(node, "buClr"), where);
  const [part, points] = [num(kid(node, "buSzPct"), "val"), num(kid(node, "buSzPts"), "val")];
  return stated({
    align: text(node, "algn") ?? undefined, left: num(node, "marL") ?? undefined, indent: num(node, "indent") ?? undefined, rtl: flag(node, "rtl") ?? undefined,
    line: space(kid(node, "lnSpc")), before: space(kid(node, "spcBef")), after: space(kid(node, "spcAft")),
    bullet, bulletColor: color ? css(color) : kid(node, "buClrTx") ? "inherit" : undefined,
    bulletSize: part !== null ? { part: part / 100000 } : points !== null ? { points: points / 100 } : kid(node, "buSzTx") ? { part: 1 } : undefined,
    bulletFont: text(kid(node, "buFont"), "typeface") ?? (kid(node, "buFontTx") ? "" : undefined), tab: num(kid(node, "tabLst", "tab"), "pos") ?? undefined,
  });
}

export function readRun(node: Element | null, where: Where): Props {
  if (!node) return {};
  const fill = kids(node).find(({ localName }) => localName === "solidFill" || localName === "gradFill" || localName === "noFill" || localName === "pattFill");
  const color = fill?.localName === "gradFill" ? colorIn(kid(fill, "gsLst", "gs"), where) : fill?.localName === "pattFill" ? colorIn(kid(fill, "fgClr"), where) : colorIn(fill, where);
  const marked = colorIn(kid(node, "highlight"), where);
  const [size, spacing, raise] = [num(node, "sz"), num(node, "spc"), num(node, "baseline")];
  const [underline, strike] = [text(node, "u"), text(node, "strike")];
  return stated({
    size: size !== null && size > 0 ? size / 100 : undefined, bold: flag(node, "b") ?? undefined, italic: flag(node, "i") ?? undefined,
    underline: underline === null ? undefined : underline !== "none", strike: strike === null ? undefined : strike !== "noStrike",
    color: color ? css(color) : undefined, font: text(kid(node, "sym"), "typeface") ?? text(kid(node, "latin"), "typeface") ?? undefined,
    caps: text(node, "cap") ?? undefined, spacing: spacing !== null ? spacing / 100 : undefined, raise: raise !== null ? raise / 100000 : undefined,
    highlight: marked ? css(marked) : undefined,
  });
}

/** The nine levels of a list style. */
export function readLevels(list: Element | null, where: Where): Props[] {
  const read = (node: Element | null) => ({ ...readParagraph(node, where), ...readRun(kid(node, "defRPr"), where) });
  const all = read(kid(list, "defPPr"));
  return Array.from({ length: 9 }, (_, at) => ({ ...all, ...read(kid(list, `lvl${at + 1}pPr`)) }));
}
export const over = (...lists: Props[][]): Props[] => Array.from({ length: 9 }, (_, at) => Object.assign({}, ...lists.map((list) => list[at])) as Props);

/** The color and font that the style of a shape gives its text. */
export function fromStyle(style: Element | null, where: Where): Props[] {
  const ref = kid(style, "fontRef");
  const color = readColor(kids(ref)[0], where);
  const font = { major: "+mj-lt", minor: "+mn-lt" }[text(ref, "idx") ?? ""];
  const props = stated({ color: color ? css(color) : undefined, font });
  return Array.from({ length: 9 }, () => props);
}

export interface Fit { size: number; line: number }
export const NO_FIT: Fit = { size: 1, line: 0 };
const POINT = 12700;
/** Pixels for a number of points. */
export const points = (value: number, where: Where) => value * POINT * where.scale;

const ALIGN: Record<string, string> = { l: "left", ctr: "center", r: "right", just: "justify", dist: "justify" };
export const DEFAULT: Css = {
  "text-align": "left", "font-weight": "400", "font-style": "normal", "letter-spacing": "normal", "text-transform": "none", "font-variant-caps": "normal", direction: "ltr",
  "margin-top": "0", "padding-left": "0", "text-indent": "0", "--bullet-at": "0", "--bullet-color": "inherit", "--bullet-size": "1em", "--bullet": '"•"',
  "white-space": "normal", "tab-size": "8", "align-content": "normal", padding: "0", "column-count": "auto", "writing-mode": "horizontal-tb",
};

/** Everything that text takes from the element around it. Always complete, so that two can be compared. */
export function textCss(props: Props, where: Where, fit = NO_FIT): Css {
  const font = props.font ?? "+mn-lt";
  const name = fontName(font, where.theme);
  const line = props.line ?? { part: 1 };
  return {
    "font-family": isSymbols(font) ? fontCss("+mn-lt") : fontCss(font),
    "font-size": px(points((props.size ?? 18) * fit.size, where)),
    "font-weight": props.bold ? "700" : "400",
    "font-style": props.italic ? "italic" : "normal",
    color: props.color ?? "var(--dark-1)",
    "text-align": ALIGN[props.align ?? "l"] ?? "left",
    "line-height": "points" in line ? px(points(line.points, where)) : short(Math.max(0.5, line.part - fit.line) * lineOf(name), 2),
    "letter-spacing": props.spacing ? px(points(props.spacing, where)) : "normal",
    "text-transform": props.caps === "all" ? "uppercase" : "none",
    "font-variant-caps": props.caps === "small" ? "small-caps" : "normal",
    direction: props.rtl ? "rtl" : "ltr",
  };
}
/** What one word can have of its own. The rest belongs to the whole paragraph. */
export const RUN_CSS = ["font-family", "font-size", "font-weight", "font-style", "color", "letter-spacing", "text-transform", "font-variant-caps"];

/** The room above and below, and how tall a line without words is. */
export function spaces(props: Props, where: Where, fit = NO_FIT) {
  const line = points((props.size ?? 18) * fit.size, where) * lineOf(fontName(props.font ?? "+mn-lt", where.theme));
  const room = (space: Space | undefined) => !space ? 0 : "points" in space ? points(space.points, where) : space.part * line;
  const own = props.line ?? { part: 1 };
  return { before: room(props.before) * (fit.line ? 1 - fit.line : 1), after: room(props.after), line: "points" in own ? points(own.points, where) : line * (own.part - fit.line) };
}

/** Where a tab leads, and where the first line of a paragraph without a bullet begins. */
export const tabCss = (props: Props, where: Where): Css => ({ "white-space": "pre-wrap", "tab-size": px(Math.max(1, (props.tab ?? 914400) - (props.tab ? props.left ?? 0 : 0)) * where.scale) });
export function edgeCss(props: Props, where: Where): Css {
  const [left, indent] = [Math.max(0, props.left ?? 0), props.indent ?? 0];
  return left || indent > 0 ? { "padding-left": px(left * where.scale), "text-indent": px(Math.max(-left, indent) * where.scale) } : {};
}

/** What only a line in a list has. */
export function itemCss(props: Props, where: Where): Css {
  const left = Math.max(0, props.left ?? 0) * where.scale;
  const char = props.bullet?.kind === "char" ? props.bullet.char ?? "•" : "•";
  const size = props.bulletSize;
  return {
    "padding-left": px(left),
    "--bullet-at": px(Math.max(0, left + (props.indent ?? 0) * where.scale)),
    "--bullet": quoted([...isSymbols(props.bulletFont) ? symbols(char) : char][0] ?? "•"),
    "--bullet-color": props.bulletColor ?? "inherit",
    "--bullet-size": !size ? "1em" : "points" in size ? px(points(size.points, where)) : `${short(size.part, 2)}em`,
  };
}

/** What `want` has that `given` does not. */
export function difference(want: Css, given: Css): Css {
  const found: Css = {};
  for (const name of new Set([...Object.keys(want), ...Object.keys(given)])) {
    const value = want[name] ?? DEFAULT[name];
    if (value !== undefined && value !== (given[name] ?? DEFAULT[name])) found[name] = value;
  }
  return found;
}
