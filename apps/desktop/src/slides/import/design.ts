import { HEIGHT, WIDTH } from "../deck";
import { css, readColor, VARIABLES } from "./color";
import { fillNode, readFill, themeFill, type Fill, type Where } from "./fill";
import { fontStack } from "./font";
import { slug, type Css } from "./html";
import { placeholder, tree, type Pack, type Part, type Theme } from "./pack";
import { makeBase, rules, type Base } from "./sheet";
import { over, readLevels, type Props } from "./style";
import { readBox } from "./text";
import { kid, kids, num, text } from "./xml";

export interface Master { part: Part; theme: Theme | null; map: Record<string, string>; cls: string; bases: Map<string, Base> }
export interface Layout { part: Part; master: Master; map: Record<string, string>; cls: string; bases: Map<Element, Base> }

const KINDS: Record<string, string> = { title: "title", ctrTitle: "title", subTitle: "subtitle", dt: "date", ftr: "footer", sldNum: "number" };
export const kindOf = (mark: Element | null) => KINDS[text(mark, "type") ?? ""] ?? "body";
const START: Props[] = Array.from({ length: 9 }, () => ({ size: 18, font: "+mn-lt" }));
const MAP = { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" };

const readMap = (node: Element | null) => Object.fromEntries([...node?.attributes ?? []].map(({ localName, value }) => [localName, value]));
/** A slide or a layout can turn light and dark around. */
export const mapOf = (part: Part, under: Record<string, string>) => {
  const own = kid(part.root, "clrMapOvr", "overrideClrMapping");
  return own ? { ...under, ...readMap(own) } : under;
};

/** The masters and layouts that the slides use, and the classes that they become. */
export class Design {
  readonly masters: Master[] = [];
  readonly layouts: Layout[] = [];
  private names = new Set<string>(["title", "subtitle", "body", "date", "footer", "number", "text", "table", "group", "shape", "crop", "line", "missing", "chart", "decor", "background"]);

  constructor(private pack: Pack, private presentation: Part, private around: Omit<Where, "theme" | "map" | "part">) {}

  where(part: Part, master: Master, map = master.map): Where {
    return { ...this.around, part, theme: master.theme, map };
  }

  layout(slide: Part): Layout {
    const part = this.pack.beside(slide, "slideLayout");
    const known = this.layouts.find((one) => one.part === part);
    if (known) return known;
    const above = part && this.pack.beside(part, "slideMaster");
    if (!part || !above) throw new Error("This PowerPoint file has a slide without a design, so it cannot be opened here.");
    let master = this.masters.find((one) => one.part === above);
    if (!master) {
      const at = this.masters.length + 1;
      master = { part: above, theme: this.pack.theme(above), map: { ...MAP, ...readMap(kid(above.root, "clrMap")) }, cls: at > 1 ? `theme-${at}` : "", bases: new Map() };
      this.masters.push(master);
    }
    const layout: Layout = { part, master, map: mapOf(part, master.map), cls: this.name(slug(text(kid(part.root, "cSld"), "name") ?? "", "layout")), bases: new Map() };
    this.layouts.push(layout);
    this.readBases(layout);
    return layout;
  }

  private name(wanted: string) {
    let name = wanted;
    for (let at = 2; this.names.has(name); at++) name = `${wanted}-${at}`;
    this.names.add(name);
    return name;
  }

  /** The kind of text that is not in a placeholder, or a kind that the master describes. */
  base(master: Master, kind: string): Base {
    const known = master.bases.get(kind);
    if (known) return known;
    const where = this.where(master.part, master);
    const mark = this.masterShape(master, kind);
    const free = kind === "text" || kind === "table";
    const props = free ? this.freeText(where) : this.levels(master, null, kind, where);
    const box = kind === "table" ? {} : readBox([kid(mark, "txBody", "bodyPr")], where).css;
    const base = makeBase([kind], `${master.cls ? `.${master.cls} ` : ""}.${kind}`, box, props, where);
    master.bases.set(kind, base);
    return base;
  }

  freeText(where: Where): Props[] {
    return over(START, readLevels(kid(this.presentation.root, "defaultTextStyle"), where));
  }

  masterShape(master: Master, kind: string): Element | null {
    const wanted = kind === "subtitle" ? "body" : kind;
    return kids(tree(master.part), "sp").find((shape) => { const mark = placeholder(shape); return mark && kindOf(mark) === wanted; }) ?? null;
  }

  /** What the master and the layout say about the text of a placeholder. */
  levels(master: Master, shape: Element | null, kind: string, where: Where): Props[] {
    const style = kind === "title" ? "titleStyle" : kind === "body" || kind === "subtitle" ? "bodyStyle" : "otherStyle";
    return over(START, readLevels(kid(master.part.root, "txStyles", style), where), readLevels(kid(this.masterShape(master, kind), "txBody", "lstStyle"), where), readLevels(kid(shape, "txBody", "lstStyle"), where));
  }

  private readBases(layout: Layout) {
    const { master, part, map } = layout;
    const where = this.where(part, master, map);
    const found = kids(tree(part), "sp").filter(placeholder).map((shape) => {
      const kind = kindOf(placeholder(shape));
      const props = this.levels(master, shape, kind, where);
      const box = readBox([kid(shape, "txBody", "bodyPr"), kid(this.masterShape(master, kind), "txBody", "bodyPr")], where).css;
      return { shape, kind, props, box, look: JSON.stringify([props, box]) };
    });
    for (const { shape, kind, props, box, look } of found) {
      const under = this.base(master, kind);
      if (look === JSON.stringify([under.props, under.box])) { layout.bases.set(shape, under); continue; }
      const looks = [...new Set(found.filter((one) => one.kind === kind).map((one) => one.look))];
      const own = looks.length > 1 ? `${kind}-${looks.indexOf(look) + 1}` : kind;
      const same = [...layout.bases.values()].find((one) => one.under === under && one.cls.at(-1) === own);
      layout.bases.set(shape, same ?? makeBase(own === kind ? [kind] : [kind, own], `.${layout.cls} .${own}`, box, props, where, under));
    }
  }

  /** The placeholder of the layout that one on a slide follows. */
  follows(layout: Layout, mark: Element): Element | null {
    const shapes = kids(tree(layout.part)).filter(placeholder);
    const [type, idx] = [text(mark, "type"), text(mark, "idx") ?? "0"];
    const kind = kindOf(mark);
    const fits = (one: Element) => kindOf(placeholder(one)) === kind;
    if (kind === "title") return shapes.find(fits) ?? null;
    return shapes.find((one) => text(placeholder(one), "idx") === idx && (type === null || fits(one) || kind === "body")) ?? (type ? shapes.find((one) => text(placeholder(one), "type") === type) ?? null : null);
  }

  /** The background that a part has, or that it takes from the one under it. */
  background(parts: { part: Part; map: Record<string, string> }[], master: Master): { fill: Fill; from: Part } | null {
    for (const { part, map } of parts) {
      const back = kid(part.root, "cSld", "bg");
      if (!back) continue;
      const where = this.where(part, master, map);
      const ref = kid(back, "bgRef");
      if (ref) {
        const color = readColor(kids(ref)[0], where);
        const fill = num(ref, "idx") ? themeFill(ref, where, WIDTH, HEIGHT) : null;
        return { fill: fill ?? (color ? { kind: "color", color } : { kind: "none" }), from: part };
      }
      const fill = readFill(fillNode(kid(back, "bgPr")), where, null, WIDTH, HEIGHT);
      if (fill) return { fill, from: part };
    }
    return null;
  }

  variables(master: Master): Css {
    const where = this.where(master.part, master);
    const css1: Css = {};
    for (const [name, variable] of Object.entries(VARIABLES)) { const color = readColor(master.theme?.colors[name], { ...where }); if (color) css1[variable] = css({ ...color, name: undefined }); }
    css1["--heading-font"] = fontStack(master.theme?.major ?? "Calibri");
    css1["--body-font"] = fontStack(master.theme?.minor ?? "Calibri");
    return css1;
  }

  /** The rules for text. A second theme also takes back what the first one said. */
  textRules(): string[] {
    const [first, ...others] = this.masters;
    for (const master of others) for (const [kind, base] of master.bases) base.under = first!.bases.get(kind) ?? null;
    const layouts = this.layouts.flatMap(({ bases }) => [...new Set(bases.values())]).filter(({ under, selector }) => under && !this.masters.some((master) => [...master.bases.values()].some((one) => one.selector === selector)));
    const all = [...this.masters.flatMap(({ bases }) => [...bases.values()]), ...layouts];
    const seen = all.filter((base) => base.seen);
    for (const base of seen) for (let under = base.under; under; under = under.under) { under.seen = true; for (const level of base.used) under.used.add(level); }
    return all.filter((base) => base.seen).flatMap(rules);
  }
}
