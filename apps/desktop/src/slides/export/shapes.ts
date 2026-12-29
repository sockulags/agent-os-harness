import type { FilmOn } from "./sources";
import type { Body, Box, Cell, Color, Entrance, Fill, Item, Line, Paragraph, Picture, Radii, Rect, Run, Shadow, Table } from "./model";

/** Writes what was measured as DrawingML. The order of the elements is the schema's, which PowerPoint insists on. */
export const xml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");
/** PowerPoint repairs a file with a number it cannot read, so none is ever written. */
const whole = (value: number) => {
  if (!Number.isFinite(value)) throw new Error("A size on the slide could not be read.");
  return Math.round(value);
};
export const emu = (px: number) => whole(px * 9525);
const points = (px: number) => Math.round(px * 75);
const share = (part: number) => whole(part * 100_000);
const between = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

export function colorXml({ r, g, b, a }: Color) {
  const hex = [r, g, b].map((part) => Math.round(between(part, 0, 255)).toString(16).padStart(2, "0")).join("").toUpperCase();
  return a >= 0.995 ? `<a:srgbClr val="${hex}"/>` : `<a:srgbClr val="${hex}"><a:alpha val="${share(between(a, 0, 1))}"/></a:srgbClr>`;
}

export function fillXml(fill: Fill | null): string {
  if (!fill || (fill.kind === "solid" && !fill.color.a)) return "<a:noFill/>";
  if (fill.kind === "solid") return `<a:solidFill>${colorXml(fill.color)}</a:solidFill>`;
  const stops = (fill.kind === "linear" ? fill.stops : fill.stops).map(([at, color]) => `<a:gs pos="${share(between(at, 0, 1))}">${colorXml(color)}</a:gs>`).join("");
  if (fill.kind === "linear") {
    const angle = Math.round((((fill.angle - 90) % 360) + 360) % 360 * 60_000) % 21_600_000;
    return `<a:gradFill rotWithShape="1"><a:gsLst>${stops}</a:gsLst><a:lin ang="${angle}" scaled="0"/></a:gradFill>`;
  }
  const [x, y] = [share(between(fill.x, 0, 1)), share(between(fill.y, 0, 1))];
  return `<a:gradFill rotWithShape="1"><a:gsLst>${stops}</a:gsLst><a:path path="circle"><a:fillToRect l="${x}" t="${y}" r="${100_000 - x}" b="${100_000 - y}"/></a:path></a:gradFill>`;
}

const DASH: Record<string, string> = { dashed: "dash", dotted: "sysDot" };
function lineXml(line: Line | null, tag = "a:ln") {
  if (!line) return tag === "a:ln" ? "<a:ln><a:noFill/></a:ln>" : `<${tag} w="0"><a:noFill/></${tag}>`;
  return `<${tag} w="${emu(line.width)}" cap="flat" cmpd="${line.style === "double" ? "dbl" : "sng"}" algn="ctr"><a:solidFill>${colorXml(line.color)}</a:solidFill><a:prstDash val="${DASH[line.style] ?? "solid"}"/>${tag === "a:ln" ? '<a:miter lim="800000"/>' : "<a:round/>"}</${tag}>`;
}

function shadowXml(shadow: Shadow | null) {
  if (!shadow) return "";
  const angle = Math.round(((Math.atan2(shadow.y, shadow.x) * 180 / Math.PI) + 360) % 360 * 60_000) % 21_600_000;
  return `<a:effectLst><a:outerShdw blurRad="${emu(shadow.blur)}" dist="${emu(Math.hypot(shadow.x, shadow.y))}" dir="${angle}" algn="ctr" rotWithShape="0">${colorXml(shadow.color)}</a:outerShdw></a:effectLst>`;
}

const place = ({ x, y, w, h, rot }: Rect & { rot: number }, tag = "a:xfrm", inside = "") =>
  `<${tag}${rot ? ` rot="${Math.round(((rot % 360) + 360) % 360 * 60_000) % 21_600_000}"` : ""}><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${Math.max(0, emu(w))}" cy="${Math.max(0, emu(h))}"/>${inside}</${tag}>`;

function outlineXml({ w, h }: Rect, radii: Radii) {
  const small = Math.min(w, h);
  const [first] = radii;
  if (radii.every((radius) => radius < 0.25)) return '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
  if (radii.every((radius) => Math.abs(radius - first) < 0.25)) {
    if (first >= small / 2 - 0.5 && Math.abs(w - h) < 1) return '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>';
    return `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${Math.min(50_000, share(first / small))}"/></a:avLst></a:prstGeom>`;
  }
  const [a, b, c, d] = radii.map(emu) as Radii;
  const [right, bottom] = [emu(w), emu(h)];
  const point = (x: number, y: number) => `<a:pt x="${x}" y="${y}"/>`;
  const arc = (radius: number, start: number) => radius ? `<a:arcTo wR="${radius}" hR="${radius}" stAng="${start * 5_400_000}" swAng="5400000"/>` : "";
  return `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="${right}" h="${bottom}">`
    + `<a:moveTo>${point(0, a)}</a:moveTo>${arc(a, 2)}<a:lnTo>${point(right - b, 0)}</a:lnTo>${arc(b, 3)}<a:lnTo>${point(right, bottom - c)}</a:lnTo>${arc(c, 0)}`
    + `<a:lnTo>${point(d, bottom)}</a:lnTo>${arc(d, 1)}<a:close/></a:path></a:pathLst></a:custGeom>`;
}

/** What a slide refers to outside itself. Each call answers with the id to use. */
export interface Links { address(url: string): string; image(data: string): string; film(film: FilmOn["film"]): { play: string; file: string } }

export class Shapes {
  private last = 1;
  /** Ids that the slide's motion points at. */
  readonly moving: { id: number; kind: "text" | "shape" | "other"; background: boolean; step: Entrance; paragraph: number | null }[] = [];

  readonly playing: (FilmOn & { id: number })[] = [];

  constructor(private links: Links, private main: string) {}

  private font(name: string) {
    return name === this.main ? "+mn-lt" : xml(name);
  }

  private look(run: Run, tag: string) {
    const attributes = [
      `lang="en-US"`, `sz="${between(points(run.size), 100, 400_000)}"`, `b="${Number(run.bold)}"`, `i="${Number(run.italic)}"`, `u="${run.underline ? "sng" : "none"}"`,
      run.strike ? 'strike="sngStrike"' : "", run.caps !== "none" ? `cap="${run.caps}"` : "", run.raise ? `baseline="${share(run.raise)}"` : "", `spc="${Math.round(run.spacing * 75)}"`, 'dirty="0"',
    ].filter(Boolean).join(" ");
    const face = this.font(run.font);
    // Without the extension PowerPoint paints every link in the theme's own color.
    const link = run.link && tag === "a:rPr" ? `<a:hlinkClick r:id="${this.links.address(run.link)}"><a:extLst><a:ext uri="{A12FA001-AC4F-418D-AE19-62706E023703}"><ahyp:hlinkClr xmlns:ahyp="http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor" val="tx"/></a:ext></a:extLst></a:hlinkClick>` : "";
    return `<${tag} ${attributes}>${fillXml(run.fill)}${shadowXml(run.shadow)}${run.mark ? `<a:highlight>${colorXml(run.mark)}</a:highlight>` : ""}<a:latin typeface="${face}"/><a:ea typeface="${face === "+mn-lt" ? "+mn-ea" : face}"/><a:cs typeface="${face === "+mn-lt" ? "+mn-cs" : face}"/>${link}</${tag}>`;
  }

  private paragraph(paragraph: Paragraph) {
    const { bullet } = paragraph;
    let mark = "<a:buNone/>";
    if (bullet && bullet.kind !== "none") {
      mark = `<a:buClr>${colorXml({ ...bullet.color, a: 1 })}</a:buClr>${bullet.font ? `<a:buFont typeface="${xml(bullet.font)}"/>` : ""}`
        + (bullet.kind === "char" ? `<a:buChar char="${xml(bullet.char)}"/>` : `<a:buAutoNum type="${bullet.char}"${bullet.start > 1 ? ` startAt="${bullet.start}"` : ""}/>`);
    }
    const percent = `<a:lnSpc><a:spcPct val="${share(paragraph.spacing)}"/></a:lnSpc><a:spcBef><a:spcPts val="${between(points(paragraph.before), 0, 158_400)}"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft>`;
    const look = `<a:pPr marL="${emu(paragraph.margin)}" indent="${emu(paragraph.indent)}" lvl="${Math.min(8, paragraph.level)}" algn="${paragraph.align}" rtl="${Number(paragraph.rtl)}">${percent}${mark}</a:pPr>`;
    let last: Run | undefined;
    const runs = paragraph.runs.map((run) => {
      if (!run) return last ? `<a:br>${this.look({ ...last, link: null }, "a:rPr")}</a:br>` : "<a:br/>";
      last = run;
      return `<a:r>${this.look(run, "a:rPr")}<a:t>${xml(run.text)}</a:t></a:r>`;
    }).join("");
    return `<a:p>${look}${runs}${last ? this.look({ ...last, link: null }, "a:endParaRPr") : ""}</a:p>`;
  }

  private body(body: Body, tag: string, fits: boolean) {
    const [left, top, right, bottom] = body.insets.map(emu);
    const settings = tag === "a:txBody" ? "<a:bodyPr/>"
      : `<a:bodyPr rot="0" vert="horz" wrap="${body.wrap ? "square" : "none"}" lIns="${left}" tIns="${top}" rIns="${right}" bIns="${bottom}" rtlCol="0" anchor="${body.anchor}" anchorCtr="0">${fits ? "<a:spAutoFit/>" : "<a:noAutofit/>"}</a:bodyPr>`;
    return `<${tag}>${settings}<a:lstStyle/>${body.paragraphs.map((paragraph) => this.paragraph(paragraph)).join("") || '<a:p><a:endParaRPr lang="en-US" sz="100"/></a:p>'}</${tag}>`;
  }

  private named(item: Item) {
    const id = ++this.last;
    // Two shapes whose names begin with !! are one to PowerPoint's Morph.
    const name = item.morph !== null ? `!!${item.morph}` : `${item.title ? "Title" : item.name} ${id - 1}`;
    if (item.step) {
      const text = item.kind === "box" && item.body !== null;
      this.moving.push({ id, kind: text ? "text" : item.kind === "box" ? "shape" : "other", background: item.kind === "box" && Boolean(item.fill || item.line), step: item.step, paragraph: null });
    }
    if (item.kind === "box") item.body?.paragraphs.forEach(({ step }, paragraph) => { if (step) this.moving.push({ id, kind: "text", background: false, step, paragraph }); });
    return `<p:cNvPr id="${id}" name="${xml(name)}"${item.alt ? ` descr="${xml(item.alt)}"` : ""}/>`;
  }

  private box(item: Box, top: boolean) {
    const only = !item.fill && !item.line && Boolean(item.body);
    const title = item.title && top && Boolean(item.body);
    const flat = !item.w || !item.h;
    const head = this.named(item);
    if (flat && !item.body) return `<p:cxnSp><p:nvCxnSpPr>${head}<p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${place(item)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom>${lineXml(item.line)}</p:spPr></p:cxnSp>`;
    return `<p:sp><p:nvSpPr>${head}<p:cNvSpPr${only && !title ? ' txBox="1"' : ""}>${title ? '<a:spLocks noGrp="1"/>' : ""}</p:cNvSpPr><p:nvPr>${title ? '<p:ph type="title"/>' : ""}</p:nvPr></p:nvSpPr>`
      + `<p:spPr>${place(item)}${outlineXml(item, item.radii)}${fillXml(item.fill)}${lineXml(item.line)}${shadowXml(item.shadow)}</p:spPr>`
      + (item.body ? this.body(item.body, "p:txBody", only) : '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody>') + "</p:sp>";
  }

  private picture(item: Picture) {
    const fade = item.opacity < 0.995 ? `<a:alphaModFix amt="${share(item.opacity)}"/>` : "";
    const vector = item.svg ? `<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${this.links.image(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(item.svg)}`)}"/></a:ext></a:extLst>` : "";
    const [left, top, right, bottom] = item.crop.map(share);
    const crop = item.crop.some((part) => part > 0.0001) ? `<a:srcRect l="${left}" t="${top}" r="${right}" b="${bottom}"/>` : "";
    const named = this.named(item);
    let film = "";
    if (item.plays) {
      const { play, file } = this.links.film(item.plays.film);
      this.playing.push({ ...item.plays, id: this.last });
      film = `<a:${item.plays.film.video ? "video" : "audio"}File r:link="${play}"/><p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}"><p14:media xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" r:embed="${file}"/></p:ext></p:extLst>`;
    }
    return `<p:pic><p:nvPicPr>${film ? named.replace(/\/>$/, '><a:hlinkClick r:id="" action="ppaction://media"/></p:cNvPr>') : named}<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr>${film}</p:nvPr></p:nvPicPr>`
      + `<p:blipFill><a:blip r:embed="${this.links.image(item.data)}">${fade}${vector}</a:blip>${crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill>`
      + `<p:spPr>${place(item)}${outlineXml(item, item.radii)}${shadowXml(item.shadow)}</p:spPr></p:pic>`;
  }

  private cell(cell: Cell) {
    const [left, top, right, bottom] = cell.body.insets.map(emu);
    const spans = `${cell.across > 1 ? ` gridSpan="${cell.across}"` : ""}${cell.down > 1 ? ` rowSpan="${cell.down}"` : ""}${cell.covered === "across" ? ' hMerge="1"' : cell.covered === "down" ? ' vMerge="1"' : ""}`;
    return `<a:tc${spans}>${this.body(cell.body, "a:txBody", false)}<a:tcPr marL="${left}" marR="${right}" marT="${top}" marB="${bottom}" anchor="${cell.body.anchor}">`
      + `${lineXml(cell.lines.left, "a:lnL")}${lineXml(cell.lines.right, "a:lnR")}${lineXml(cell.lines.top, "a:lnT")}${lineXml(cell.lines.bottom, "a:lnB")}${fillXml(cell.fill)}</a:tcPr></a:tc>`;
  }

  private table(item: Table) {
    return `<p:graphicFrame><p:nvGraphicFramePr>${this.named(item)}<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${place(item, "p:xfrm")}`
      + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr/>'
      + `<a:tblGrid>${item.columns.map((width) => `<a:gridCol w="${emu(width)}"/>`).join("")}</a:tblGrid>`
      + `${item.rows.map((row) => `<a:tr h="${emu(row.height)}">${row.cells.map((cell) => this.cell(cell)).join("")}</a:tr>`).join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
  }

  item(item: Item, top = true): string {
    if (item.kind === "box") return this.box(item, top);
    if (item.kind === "picture") return this.picture(item);
    if (item.kind === "table") return this.table(item);
    const inside = `<a:chOff x="${emu(item.x)}" y="${emu(item.y)}"/><a:chExt cx="${emu(item.w)}" cy="${emu(item.h)}"/>`;
    return `<p:grpSp><p:nvGrpSpPr>${this.named(item)}<p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr>${place(item, "a:xfrm", inside)}</p:grpSpPr>${item.items.map((child) => this.item(child, false)).join("")}</p:grpSp>`;
  }
}
