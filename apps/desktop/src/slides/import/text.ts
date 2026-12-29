import type { Where } from "./fill";
import { isSymbols, symbols } from "./font";
import { node, px, type Css, type Node } from "./html";
import { added, levelOf, type Base, type Level } from "./sheet";
import { difference, NO_FIT, over, readLevels, readParagraph, readRun, RUN_CSS, spaces, textCss, itemCss, edgeCss, tabCss, type Fit, type Props } from "./style";
import { kid, kids, num } from "./xml";

interface Run { text: string; props: Props; link: string | null }
interface Paragraph { runs: Run[]; props: Props; level: number; at: number }
/** A paragraph as it goes on the slide. */
interface Written { level: number; at: number; look: Level; edge: Css; room: { before: number; after: number; line: number }; kids: (Node | string)[]; list: "ul" | "ol" | null; number: number; format: string }

const MAX_TEXT = 100_000;

function readRuns(paragraph: Element, props: Props, where: Where): Run[] {
  const runs: Run[] = [];
  for (const part of kids(paragraph)) {
    const own = kid(part, "rPr");
    if (part.localName === "br") runs.push({ text: "\n", props: { ...props, ...readRun(own, where) }, link: null });
    if (part.localName === "m" || part.localName === "oMathPara") where.missed.add("Equations");
    if (part.localName !== "r" && part.localName !== "fld") continue;
    const mine = { ...props, ...readRun(own, where) };
    const target = where.pack.named(where.part, kid(own, "hlinkClick"), "id");
    const link = target?.external && /^(https?:\/\/|mailto:)/i.test(target.target) ? target.target : null;
    let words = (kid(part, "t")?.textContent ?? "").slice(0, MAX_TEXT).replace(/_x000[bB]_|\v/g, "\n").replace(/[\r\n]+/g, (found) => found.includes("\n") ? "\n" : " ");
    if (isSymbols(mine.font)) { words = symbols(words); mine.font = props.font; }
    if (words) runs.push({ text: words, props: mine, link });
  }
  return runs;
}

/** The text around a run: one element for what it means, with a style for the rest. */
function wrap(run: Run, given: Css, where: Where, fit: Fit): (Node | string)[] {
  const { props } = run;
  const style = difference(pick(textCss(props, where, fit)), pick(given));
  const lines = run.text.split("\n");
  let inner: (Node | string)[] = lines.flatMap((line, at) => [...at ? [node("br")] : [], ...line ? [line] : []]);
  if (run.text === "\n") return inner;
  if (run.link) delete style.color;
  if (props.highlight) style["background-color"] = props.highlight;
  const tags: string[] = [];
  if (style["font-weight"] === "700") { tags.push("strong"); delete style["font-weight"]; }
  if (style["font-style"] === "italic") { tags.push("em"); delete style["font-style"]; }
  if (props.underline && !run.link) tags.push("u");
  if (props.strike) tags.push("s");
  if (props.raise) tags.push(props.raise > 0 ? "sup" : "sub");
  if (run.link) tags.push("a");
  if (!tags.length && Object.keys(style).length) tags.push("span");
  tags.forEach((tag, at) => {
    const outer = at === tags.length - 1;
    inner = [node(tag, { kids: inner, style: outer ? style : {}, attrs: tag === "a" ? { href: run.link! } : {} })];
  });
  return inner;
}
const pick = (css: Css): Css => Object.fromEntries(RUN_CSS.map((name) => [name, css[name]!]));

/** The look that most of the letters have, so that few words need one of their own. */
function common(runs: Run[], props: Props, where: Where, fit: Fit): Css {
  const whole = textCss(props, where, fit);
  const looks = runs.filter(({ text }) => text.trim()).map((run) => [textCss(run.props, where, fit), run.text.length] as const);
  if (!looks.length) return runs[0] ? { ...whole, ...pick(textCss(runs[0].props, where, fit)) } : whole;
  for (const name of RUN_CSS) {
    const counts = new Map<string, number>();
    for (const [look, length] of looks) counts.set(look[name]!, (counts.get(look[name]!) ?? 0) + length);
    whole[name] = [...counts].sort((a, b) => b[1] - a[1])[0]![0];
  }
  return whole;
}

const NUMBERS: Record<string, string> = { alphaLc: "lower-alpha", alphaUc: "upper-alpha", romanLc: "lower-roman", romanUc: "upper-roman", arabic: "decimal" };
/** How a number is written, or nothing for the plain `1.` */
function format(type: string) {
  const [, name = "arabic", end = "Period"] = /^([a-z]+(?:Lc|Uc)?)(ParenBoth|ParenR|Period|Plain|Minus)?/.exec(type) ?? [];
  const kind = NUMBERS[name] ?? "decimal";
  const count = kind === "decimal" ? "counter(n)" : `counter(n, ${kind})`;
  const written = end === "ParenBoth" ? `"(" ${count} ")"` : end === "ParenR" ? `${count} ")"` : end === "Plain" ? count : end === "Minus" ? `${count} "-"` : `${count} "."`;
  return written === 'counter(n) "."' ? "" : written;
}

const isBreak = (one: Node | string | undefined) => typeof one === "object" && one.tag === "br";

function write(paragraphs: Paragraph[], where: Where, fit: Fit): Written[] {
  const counts: { number: number; type: string }[] = [];
  return paragraphs.map(({ runs, props, level, at }) => {
    const look = { ...levelOf(props, where), text: common(runs, props, where, fit), item: itemCss(props, where) };
    // The room between lines goes by the size that the words have, not by the size they could have had.
    const size = runs.filter(({ text }) => text.trim()).reduce((most, run) => Math.max(most, run.props.size ?? 18), 0) || runs[0]?.props.size || props.size;
    const all: Run[] = [];
    // Office splits a line into many runs that look the same.
    for (const run of runs) {
      const last = all.at(-1);
      if (last && last.link === run.link && JSON.stringify(last.props) === JSON.stringify(run.props) && run.text !== "\n" && last.text !== "\n") last.text += run.text;
      else all.push({ ...run });
    }
    const words = all.map(({ text }) => text).join("");
    if (words.includes("\t")) Object.assign(look.text, tabCss(props, where));
    else if (/ {2}|^ |\n /.test(words)) look.text["white-space"] = "pre-wrap";
    const last = all.at(-1);
    if (last && last.text !== "\n") last.text = last.text.replace(/ +$/, "");
    const kids = all.flatMap((run) => wrap(run, look.text, where, fit));
    // A browser gives a break at the very end no line of its own.
    if (isBreak(kids.at(-1))) kids.push(node("br"));
    const bullet = words.trim() ? props.bullet : undefined;
    const list = bullet?.kind === "char" && bullet.char?.trim() ? "ul" : bullet?.kind === "auto" ? "ol" : null;
    let number = 0;
    if (list === "ol") {
      const type = `${bullet!.type}/${bullet!.start}`;
      const known = counts[level];
      number = known?.type === type ? known.number + 1 : bullet!.start ?? 1;
      counts[level] = { number, type };
    } else if (words.trim()) counts.length = Math.min(counts.length, level);
    counts.length = Math.min(counts.length, level + 1);
    return { level, at, look, edge: edgeCss(props, where), room: spaces({ ...props, size }, where, fit), kids, list, number, format: list === "ol" ? format(bullet!.type ?? "") : "" };
  });
}

export interface TextOptions {
  base: Base;
  /** The settings of the box, from the shape and from what it follows. */
  body: Box;
  /** Lies between the kind of text and the shape: the color its style gives. */
  style?: Props[];
  heading?: "h1" | "h2" | null;
  /** The click that brings a paragraph, by its place in the text. */
  steps?: Map<number, Record<string, string>>;
}

/** The text of a shape as one element, or null when it has none. */
export function readText(body: Element | null, where: Where, { base, body: box, style, heading, steps }: TextOptions): Node | null {
  const { fit } = box;
  const levels = over(base.props, style ?? [], readLevels(kid(body, "lstStyle"), where));
  const paragraphs = kids(body, "p").map((paragraph, at): Paragraph => {
    const ppr = kid(paragraph, "pPr");
    const level = Math.max(0, Math.min(8, num(ppr, "lvl") ?? 0));
    const props = { ...levels[level]!, ...readParagraph(ppr, where) };
    const runs = readRuns(paragraph, props, where);
    return { runs, level, at, props: runs.length ? props : { ...props, ...readRun(kid(paragraph, "endParaRPr"), where) } };
  });
  const empty = ({ runs }: Paragraph) => !runs.some((run) => run.text.trim());
  if (paragraphs.every(empty)) return null;
  // Empty lines at the end only matter where they push the text up.
  if (box.css["align-content"] === "normal" || !box.css["align-content"]) while (empty(paragraphs.at(-1)!)) paragraphs.pop();
  base.seen = true;
  const lines = write(paragraphs, where, fit);
  if (/center/.test(box.css["align-content"] ?? "")) for (const { kids } of lines) while (lines.length === 1 && isBreak(kids[0]) && isBreak(kids.at(-1)) && isBreak(kids.at(-2)) && kids.length > 3) { kids.shift(); kids.splice(-2, isBreak(kids.at(-3)) ? 1 : 2); }
  const result = heading ? title(lines, base, heading) : assemble(lines, base, steps);
  Object.assign(result.style, difference(box.css, base.box));
  if (result.tag === "p") {
    const { "padding-left": left = "0", "text-indent": indent = "0" } = lines[0]!.edge;
    if (parseFloat(left)) result.style["padding-left"] = px(box.insets[0] + parseFloat(left));
    if (indent !== "0") result.style["text-indent"] = indent;
  }
  return result;
}

const plain = (css: Css, given: Css) => difference(css, given);

function title(lines: Written[], base: Base, tag: "h1" | "h2"): Node {
  const most = lines.reduce((a, b) => JSON.stringify(b.kids).length > JSON.stringify(a.kids).length ? b : a);
  return node(tag, { cls: [...base.cls], style: plain(most.look.text, base.levels[0]!.text), kids: lines.flatMap((line, at) => {
    const own = difference(pick(line.look.text), pick(most.look.text));
    return [...at ? [node("br")] : [], ...Object.keys(own).length && line.kids.length ? [node("span", { style: own, kids: line.kids })] : line.kids];
  }) });
}

function assemble(lines: Written[], base: Base, steps?: Map<number, Record<string, string>>): Node {
  const [first] = base.levels as [Level, ...Level[]];
  const stepped = (line: Written) => steps?.get(line.at) ?? {};
  if (lines.length === 1 && !lines[0]!.list) {
    const line = lines[0]!;
    return node("p", { cls: [...base.cls], style: plain(line.look.text, first.text), kids: line.kids, attrs: stepped(line) });
  }
  // What the whole text shares stands once, on the element around it.
  const shared: Css = {};
  const tops = lines.filter(({ level, kids }) => level === 0 && kids.length);
  for (const name of Object.keys(tops[0]?.look.text ?? {})) {
    // Kept spaces around the lines of the file itself would show as empty lines.
    if (name === "white-space") continue;
    const value = tops[0]!.look.text[name]!;
    if (value !== first.text[name] && tops.every(({ look }) => look.text[name] === value)) shared[name] = value;
  }
  const given = (level: number) => ({ ...first.text, ...shared, ...added(base, level) });
  const hasItems = base.props.some(({ bullet }) => bullet && bullet.kind !== "none");
  const givenItem = (level: number): Css => hasItems ? base.levels[level]!.item : {};

  const parts: Node[] = [];
  let list: Node | null = null;
  let kind = "";
  let expected = 0;
  let before: Written | null = null;
  let extra = 0;
  const solid = lines.every((line, at) => !line.kids.length && at > 0 || line.list === lines[0]!.list && line.format === lines[0]!.format && line.list);
  for (const line of lines) {
    if (line.level) base.used.add(line.level);
    // An empty line between two others is room between them.
    if (!line.kids.length && before) {
      extra += line.room.line + before.room.after + line.room.before;
      before = line;
      continue;
    }
    const cls = line.level ? [`l${line.level + 1}`] : [];
    const gap: Css = before ? { "margin-top": px(before.room.after + line.room.before + extra) } : {};
    const style = plain(line.look.text, given(line.level));
    if (line.list) {
      Object.assign(style, difference(line.look.item, givenItem(line.level)));
      if (line.list === "ol") delete style["--bullet"];
      const same = `${line.list}${line.format}`;
      const fresh = !list || kind !== same;
      if (fresh) {
        list = node(line.list, { style: { ...line.format ? { "--number": line.format } : {}, ...line.list === "ol" && line.number !== 1 ? { "counter-reset": `n ${line.number - 1}` } : {} } });
        if (before && !solid) Object.assign(list.style, difference(gap, base.levels[0]!.gap));
        parts.push(list);
        kind = same;
        expected = line.number;
      } else Object.assign(style, difference(gap, base.levels[line.level]!.gap));
      if (line.list === "ol") {
        if (line.number !== expected) style["counter-reset"] = `n ${line.number - 1}`;
        expected = line.number + 1;
      }
      list!.kids.push(node("li", { cls, style, kids: line.kids, attrs: stepped(line) }));
    } else {
      list = null;
      if (before) Object.assign(style, difference(gap, base.levels[line.level]!.gap));
      Object.assign(style, difference(line.edge, {}));
      parts.push(node("p", { cls, style, kids: line.kids.length ? line.kids : [node("br")], attrs: stepped(line) }));
    }
    before = line;
    extra = 0;
  }
  if (parts.length === 1 && solid) return Object.assign(parts[0]!, { cls: [...base.cls], style: { ...shared, ...parts[0]!.style } });
  return node("div", { cls: [...base.cls], style: shared, kids: parts });
}

export interface Box { css: Css; fit: Fit; vertical: "" | "vert" | "vert270"; wrap: boolean; insets: [number, number, number, number]; anchor: string }

/** How text stands in its box. The first element that says something wins. */
export function readBox(elements: (Element | null)[], where: Where): Box {
  const own = (name: string) => { for (const one of elements) { const value = one?.getAttribute(name); if (value !== null && value !== undefined) return value; } return null; };
  const inset = (name: string, or: number) => { const value = Number(own(name) ?? or); return (Number.isFinite(value) ? value : or) * where.scale; };
  const insets: Box["insets"] = [inset("lIns", 91440), inset("tIns", 45720), inset("rIns", 91440), inset("bIns", 45720)];
  const anchor = own("anchor") ?? "t";
  const [l, t, r, b] = insets.map((one) => px(one)) as [string, string, string, string];
  const css: Css = { padding: l === r && t === b ? l === t ? l : `${t} ${l}` : `${t} ${r} ${b} ${l}` };
  if (anchor === "ctr") css["align-content"] = "unsafe center";
  if (anchor === "b") css["align-content"] = "unsafe end";
  const columns = Number(own("numCol") ?? 1);
  if (columns > 1 && columns <= 16) css["column-count"] = String(columns);
  const wrap = own("wrap") !== "none";
  if (!wrap) css["white-space"] = "nowrap";
  const auto = kid(elements[0], "normAutofit");
  const vert = own("vert") ?? "horz";
  if (/wordArt/i.test(vert)) where.missed.add("Text with its letters on top of each other, now in lines");
  return {
    css, wrap, insets, anchor, vertical: vert === "vert270" ? "vert270" : /^(vert|eaVert|mongolianVert)$/.test(vert) ? "vert" : "",
    fit: auto ? { size: Math.max(0.1, (num(auto, "fontScale") ?? 100000) / 100000), line: (num(auto, "lnSpcReduction") ?? 0) / 100000 } : NO_FIT,
  };
}
