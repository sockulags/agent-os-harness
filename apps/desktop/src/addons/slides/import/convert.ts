import { HEIGHT, WIDTH } from "../deck";
import { Design, mapOf, type Layout, type Master } from "./design";
import { fillCss, type Fill, type Where } from "./fill";
import { declare, escape, node, px, slug, write, type Css, type Node } from "./html";
import { Media, Missed, type MediaFile } from "./media";
import { readNotes } from "./notes";
import { Pack, placeholder, tree, type Part } from "./pack";
import { pictureIn } from "./picture";
import { slideFrame } from "./place";
import { readSteps, readTransition } from "./timing";
import { readShapes, type Walk } from "./walk";
import { flag, kid, num, text } from "./xml";

export interface Converted { html: string; media: MediaFile[]; missed: string[]; slides: number }

/** As much as a file that opens beside the thread can hold. */
const MAX_HTML = 2 * 1024 * 1024;
const TOO_LONG = "These slides hold more than fits in one slides file (2 MB). Split the PowerPoint file and open the parts.";

const SHARED = `  body { margin: 0; }
  section { position: relative; box-sizing: border-box; width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; background: var(--light-1); color: var(--dark-1); font-family: var(--body-font); }
  section > *, .decor > *, .group > *, .shape > *, .crop > * { position: absolute; box-sizing: border-box; margin: 0; }
  h1, h2, th { font-size: inherit; font-weight: inherit; text-align: inherit; }
  h1, h2, p, ul, ol { margin: 0; }
  p, h1, h2, li { overflow-wrap: break-word; }
  strong { font-weight: 700; }
  a { color: var(--link); }
  sup, sub { font-size: 0.66em; line-height: 0; }
  [data-notes] { display: none; }`;
const LISTS = `  ul, ol { list-style: none; padding: 0; margin: 0; }
  ol { counter-reset: n; }
  li { position: relative; }
  ol > li { counter-increment: n; }
  ul > li::before, ol > li::before { position: absolute; left: var(--bullet-at, 0); color: var(--bullet-color, inherit); }
  ul > li::before { content: var(--bullet, "•"); font-family: Arial, sans-serif; font-size: var(--bullet-size, 1em); font-weight: 400; }
  ol > li::before { content: var(--number, counter(n) "."); white-space: nowrap; }`;
const TABLES = `  .table { border-collapse: collapse; table-layout: fixed; }
  td, th { border: var(--rule, 0); padding: var(--room, 0); vertical-align: var(--stand, top); overflow-wrap: break-word; }
  td p, td ul, td ol, th p { margin: 0; }`;
const MISSING = "  .missing { align-content: center; padding: 8px; border: 2px dashed currentColor; color: #6b6b6b; background: #f3f3f3; font-size: 20px; line-height: 1.2; text-align: center; overflow: hidden; }";
const DECOR = "  .decor { inset: 0; overflow: hidden; }";
const PICTURES = "  .crop { overflow: hidden; }";
const DRAWN = "  .shape > svg { left: 0; top: 0; width: 100%; height: 100%; overflow: visible; }";

interface Decor { nodes: Node[]; back: Css; image: Node | null }

const breathe = () => new Promise<void>((done) => { setTimeout(done); });

/** Turns a PowerPoint file into slides: one HTML file and its pictures. `progress` hears how far it is. */
export async function convert(data: Uint8Array, { title, folder }: { title: string; folder: string }, progress: (slide: number, of: number) => void = () => undefined): Promise<Converted> {
  const pack = new Pack(data);
  const { part: presentation, slides } = pack.presentation();
  if (!slides.length) throw new Error("There are no slides in this PowerPoint file.");
  const missed = new Missed();
  const media = new Media(pack, folder, missed);
  const size = kid(presentation.root, "sldSz");
  const [w, h] = [Math.max(1, num(size, "cx") ?? 12192000), Math.max(1, num(size, "cy") ?? 6858000)];
  const scale = Math.min(WIDTH / w, HEIGHT / h);
  const [side, top] = [(WIDTH - w * scale) / 2, (HEIGHT - h * scale) / 2];
  let count = 0;
  const design = new Design(pack, presentation, { pack, media, missed, scale, next: () => ++count });
  const decorRules: string[] = [];
  const decors = new Map<Layout, Map<boolean, Decor>>();
  const walkOf = (where: Where, layout: Layout): Walk => ({ where, design, layout, frame: slideFrame(where, side, top), steps: null, heading: "h2", named: null, side, depth: 0 });

  const backOf = (fill: Fill | null): { css: Css; image: Node | null } => {
    if (fill?.kind === "picture" && fill.src) {
      const tiled = !!kid(fill.node, "tile");
      const { image, cut } = tiled ? pictureIn(fill.node, fill.src, "", WIDTH, HEIGHT) : pictureIn(fill.node, fill.src, "", w * scale, h * scale);
      image.cls = ["background"];
      // An older 4:3 slide keeps its whole picture, as its words are placed to stand on it. A pattern can go on to the edges.
      if (side || top) Object.assign(image.style, tiled ? { "object-fit": "cover" } : cut ? { left: px(side + parseFloat(image.style.left!)), top: px(top + parseFloat(image.style.top!)) } : { left: px(side), top: px(top), width: px(w * scale), height: px(h * scale) });
      return { css: {}, image };
    }
    const paint = fillCss(fill, WIDTH, HEIGHT);
    return { css: paint && paint !== "var(--light-1)" ? { background: paint } : {}, image: null };
  };

  /** What the layout and its master draw on every slide. Its places and colors stand once, in the design. */
  const decorOf = (layout: Layout, withMaster: boolean): Decor => {
    const known = decors.get(layout)?.get(withMaster);
    if (known) return known;
    const { master, part, map } = layout;
    const free = (shape: Element) => !placeholder(shape);
    const nodes = [
      ...withMaster ? readShapes(tree(master.part), walkOf(design.where(master.part, master), layout), free) : [],
      ...readShapes(tree(part), walkOf(design.where(part, master, map), layout), free),
    ];
    for (const one of nodes) {
      const name = `decor-${decorRules.length + 1}`;
      decorRules.push(`.${name} { ${declare(one.style)}; }`);
      one.cls.push(name);
      one.style = {};
    }
    const found = design.background([{ part, map }, { part: master.part, map: master.map }], master);
    const { css, image } = backOf(found?.fill ?? null);
    const decor = { nodes, back: css, image };
    decors.set(layout, (decors.get(layout) ?? new Map<boolean, Decor>()).set(withMaster, decor));
    return decor;
  };

  const sections: Node[] = [];
  const names: Walk["named"][] = [];
  let length = 0;
  for (const [index, slide] of slides.entries()) {
    progress(index + 1, slides.length);
    await breathe();
    missed.slide = index + 1;
    const layout = design.layout(slide);
    const { master } = layout;
    const map = mapOf(slide, layout.map);
    const where = design.where(slide, master, map);
    const steps = readSteps(slide.root, missed);
    const whole = flag(slide.root, "showMasterSp") !== false;
    const withMaster = flag(layout.part.root, "showMasterSp") !== false;
    const decor = decorOf(layout, withMaster);
    const mark = text(layout.part.root, "type");
    const named: NonNullable<Walk["named"]> = [];
    const inner = readShapes(tree(slide), { ...walkOf(where, layout), steps, named, heading: mark === "title" || index === 0 ? "h1" : "h2" });
    const own = design.background([{ part: slide, map }], master);
    const back = own ? backOf(own.fill) : null;
    const image = back ? back.image : decor.image;
    const notes = readNotes(pack, slide);
    if (flag(slide.root, "show") === false) missed.add("Hidden slides, which are now shown");
    if ([...slide.rels.values()].some(({ type }) => type === "comments")) missed.add("Comments");
    const section = node("section", {
      cls: [master.cls, layout.cls].filter(Boolean), style: back && (!back.image || decor.back.background) ? { background: back.css.background ?? "var(--light-1)" } : {},
      kids: [...image ? [structuredClone(image)] : [], ...whole && decor.nodes.length ? [node("div", { cls: ["decor"], kids: structuredClone(decor.nodes) })] : [], ...inner, ...notes ? [notes] : []],
    });
    const transition = readTransition(slide.root, missed);
    if (transition) section.attrs["data-transition"] = transition;
    sections.push(section);
    names.push(named);
    length += write(section).length;
    if (length > MAX_HTML) throw new Error(TOO_LONG);
  }
  missed.slide = 0;
  pair(sections, names);
  const ways = new Set(sections.slice(1).map(({ attrs }) => attrs["data-transition"] ?? ""));
  const [way] = ways;
  const all = ways.size === 1 && way && way !== "morph" ? way : "";
  if (all) for (const { attrs } of sections) if (attrs["data-transition"] === all) delete attrs["data-transition"];

  const body = sections.map((section) => write(section)).join("\n\n");
  const layoutRules = design.layouts.flatMap((layout) => {
    const { background } = [...decors.get(layout)?.values() ?? []][0]?.back ?? {};
    return background ? [`.${layout.cls} { background: ${background}; }`] : [];
  });
  const theme = (master: Master, at: number) => `${at ? `.${master.cls}` : ":root"} {\n${Object.entries(design.variables(master)).map(([name, value]) => `    ${name}: ${value};`).join("\n")}\n  }`;
  const has = (what: string) => body.includes(what);
  const style = [
    ...design.masters.map((master, at) => `  ${theme(master, at)}`), SHARED,
    ...has('class="decor') ? [DECOR] : [], ...has("<li") ? [LISTS] : [], ...has("<table") ? [TABLES] : [], ...has('class="crop') ? [PICTURES] : [], ...has("<svg") ? [DRAWN] : [], ...has('class="missing') ? [MISSING] : [],
    ...[...design.textRules(), ...layoutRules, ...decorRules].map((rule) => `  ${rule}`),
  ].join("\n");
  const html = `<!doctype html>\n<html lang="${language(slides)}">\n<head>\n<meta charset="utf-8">\n<title>${escape(title)}</title>\n<style>\n${style}\n</style>\n</head>\n<body${all ? ` data-transition="${all}"` : ""}>\n\n${body}\n\n</body>\n</html>\n`;
  if (new TextEncoder().encode(html).length > MAX_HTML) throw new Error(TOO_LONG);
  return { html, media: media.files, missed: missed.list(), slides: slides.length };
}

/** A morph moves what two slides share. Office finds it by its name. */
function pair(sections: Node[], names: Walk["named"][]) {
  sections.forEach((section, at) => {
    if (section.attrs["data-transition"] !== "morph" || !at) return;
    const [before, after] = [names[at - 1]!, names[at]!];
    const once = (list: NonNullable<Walk["named"]>, name: string, kind: string) => { const found = list.filter((one) => one.name === name && one.kind === kind); return found.length === 1 ? found[0]! : null; };
    for (const { name, kind } of after) {
      const [from, to] = [once(before, name, kind), once(after, name, kind)];
      if (!from || !to || !name) continue;
      const key = from.node.attrs["data-morph"] ?? slug(name.replace(/^!!/, ""), "thing");
      if (before.some(({ node }) => node !== from.node && node.attrs["data-morph"] === key)) continue;
      from.node.attrs["data-morph"] = key;
      to.node.attrs["data-morph"] = key;
    }
  });
}

function language(slides: Part[]) {
  for (const { root } of slides.slice(0, 3)) for (const node of root.getElementsByTagNameNS("*", "rPr")) {
    const found = /^[a-z]{2,3}(-[A-Z]{2})?$/.exec(node.getAttribute("lang") ?? "");
    if (found) return found[0];
  }
  return "en";
}
