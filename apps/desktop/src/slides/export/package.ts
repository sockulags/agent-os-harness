import { emu, fillXml, Shapes, xml } from "./shapes";
import type { Item, SlideModel } from "./model";
import { timingXml, transitionXml } from "./timing";
import { typeOf, type Film } from "./sources";
import { zip } from "./zip";

/** The parts of a .pptx around its slides. */
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const ALL = `${A} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const TYPE = "application/vnd.openxmlformats-officedocument.presentationml.";
const ROOT = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const MAP = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"';
const [WIDE, HIGH] = [emu(1280), emu(720)];

type Rel = [id: string, type: string, target: string, external?: boolean];
const rels = (list: Rel[]) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target, external]) =>
  `<Relationship Id="${id}" Type="${type.includes(":") ? type : `${REL}/${type}`}" Target="${xml(target)}"${external ? ' TargetMode="External"' : ""}/>`).join("")}</Relationships>`;

function theme(font: string) {
  const colors = { dk1: "000000", lt1: "FFFFFF", dk2: "44546A", lt2: "E7E6E6", accent1: "4472C4", accent2: "ED7D31", accent3: "A5A5A5", accent4: "FFC000", accent5: "5B9BD5", accent6: "70AD47", hlink: "0563C1", folHlink: "954F72" };
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const three = (text: string) => text.repeat(3);
  const face = `<a:latin typeface="${xml(font)}"/><a:ea typeface=""/><a:cs typeface=""/>`;
  return `${HEAD}<a:theme ${A} name="Slides"><a:themeElements><a:clrScheme name="Slides">${Object.entries(colors).map(([name, value]) => `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`).join("")}</a:clrScheme>`
    + `<a:fontScheme name="Slides"><a:majorFont>${face}</a:majorFont><a:minorFont>${face}</a:minorFont></a:fontScheme>`
    + `<a:fmtScheme name="Slides"><a:fillStyleLst>${three(fill)}</a:fillStyleLst><a:lnStyleLst>${three(`<a:ln w="9525" cap="flat" cmpd="sng" algn="ctr">${fill}<a:prstDash val="solid"/></a:ln>`)}</a:lnStyleLst>`
    + `<a:effectStyleLst>${three("<a:effectStyle><a:effectLst/></a:effectStyle>")}</a:effectStyleLst><a:bgFillStyleLst>${three(fill)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
}

const level = (tag: string, size: number) => `<a:${tag} marL="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="${size}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:${tag}>`;
const levels = (size: number) => Array.from({ length: 9 }, (_, index) => level(`lvl${index + 1}pPr`, size)).join("");
const PAGE = { x: emu(88), y: emu(60), w: emu(1104), h: emu(120) };
const holder = (id: number, name: string, kind: string, at = "", text = "") =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"${kind.includes("sldImg") ? ' noRot="1" noChangeAspect="1"' : ""}/></p:cNvSpPr><p:nvPr><p:ph ${kind}/></p:nvPr></p:nvSpPr><p:spPr>${at}</p:spPr>${kind.includes("sldImg") ? "" : `<p:txBody><a:bodyPr/><a:lstStyle/>${text}</p:txBody>`}</p:sp>`;
const at = (x: number, y: number, w: number, h: number) => `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`;
const words = (text: string) => `<a:p><a:r><a:rPr lang="en-US"/><a:t>${xml(text)}</a:t></a:r></a:p>`;
const TITLE = holder(2, "Title 1", 'type="title"', at(PAGE.x, PAGE.y, PAGE.w, PAGE.h), words("Title"));

const master = `${HEAD}<p:sldMaster ${ALL}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${ROOT}${TITLE}</p:spTree></p:cSld><p:clrMap ${MAP}/>`
  + `<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>${level("lvl1pPr", 4400)}</p:titleStyle><p:bodyStyle>${levels(2400)}</p:bodyStyle><p:otherStyle>${levels(1800)}</p:otherStyle></p:txStyles></p:sldMaster>`;
const layout = (name: string, type: string, inside: string) => `${HEAD}<p:sldLayout ${ALL} type="${type}" preserve="1"><p:cSld name="${name}"><p:spTree>${ROOT}${inside}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
const IMAGE = at(685800, 1143000, 5486400, 3086100);
const NOTE = at(685800, 4400550, 5486400, 3600450);
const notesMaster = `${HEAD}<p:notesMaster ${ALL}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${ROOT}${holder(2, "Slide Image Placeholder 1", 'type="sldImg" idx="2"', IMAGE)}${holder(3, "Notes Placeholder 2", 'type="body" sz="quarter" idx="3"', NOTE, words("Notes"))}</p:spTree></p:cSld><p:clrMap ${MAP}/><p:notesStyle>${levels(1200)}</p:notesStyle></p:notesMaster>`;
const notesPage = (lines: string[]) => `${HEAD}<p:notes ${ALL}><p:cSld><p:spTree>${ROOT}${holder(2, "Slide Image Placeholder 1", 'type="sldImg"')}${holder(3, "Notes Placeholder 2", 'type="body" idx="1"', "", lines.map(words).join(""))}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;

/** The font most of the letters are in, which becomes the theme's. */
function mainFont(slides: SlideModel[]) {
  const counts = new Map<string, number>();
  const count = (item: Item) => {
    if (item.kind === "group") item.items.forEach(count);
    const bodies = item.kind === "box" && item.body ? [item.body] : item.kind === "table" ? item.rows.flatMap((row) => row.cells.map((cell) => cell.body)) : [];
    for (const body of bodies) for (const { runs } of body.paragraphs) for (const run of runs) if (run) counts.set(run.font, (counts.get(run.font) ?? 0) + run.text.length);
  };
  for (const { items } of slides) items.forEach(count);
  return [...counts].sort(([, a], [, b]) => b - a)[0]?.[0] ?? "Arial";
}

function bytesOf(address: string): { kind: string; bytes: Uint8Array<ArrayBuffer> } {
  const [, kind = "png", rest = "", data = ""] = /^data:image\/([a-z+]+)([^,]*),(.*)$/is.exec(address) ?? [];
  const text = /;base64/i.test(rest) ? atob(decodeURIComponent(data)) : null;
  const ending = kind.toLowerCase().replace("svg+xml", "svg").replace("jpg", "jpeg");
  return { kind: ending, bytes: text === null ? new TextEncoder().encode(decodeURIComponent(data)) : Uint8Array.from(text, (char) => char.charCodeAt(0)) };
}

export async function pptx(slides: SlideModel[], title: string): Promise<Uint8Array<ArrayBuffer>> {
  const font = mainFont(slides);
  const files: { path: string; data: string | Uint8Array<ArrayBuffer> }[] = [];
  const types: [path: string, type: string][] = [];
  const pictures = new Map<string, string>();
  const media: typeof files = [];
  const part = (path: string, type: string, data: string, links: Rel[]) => {
    files.push({ path, data });
    types.push([path, type]);
    if (links.length) files.push({ path: path.replace(/([^/]+)$/, "_rels/$1.rels"), data: rels(links) });
  };
  const picture = (address: string) => {
    let path = pictures.get(address);
    if (!path) {
      const { kind, bytes } = bytesOf(address);
      path = `media/image${pictures.size + 1}.${kind}`;
      pictures.set(address, path);
      media.push({ path: `ppt/${path}`, data: bytes });
    }
    return `../${path}`;
  };

  const films = new Map<Film, string>();
  const filmPart = (film: Film) => {
    let path = films.get(film);
    if (!path) {
      path = `media/media${films.size + 1}.${film.ending}`;
      films.set(film, path);
      media.push({ path: `ppt/${path}`, data: film.bytes });
    }
    return `../${path}`;
  };

  const noted = slides.some(({ notes }) => notes.length);
  slides.forEach((slide, index) => {
    const links: Rel[] = [];
    const link = (type: string, target: string, external?: boolean) => {
      const known = links.find(([, a, b]) => a === type && b === target);
      if (known) return known[0];
      const id = `rId${links.length + 1}`;
      links.push(external ? [id, type, target, true] : [id, type, target]);
      return id;
    };
    const titled = slide.items.some((item) => item.title);
    link("slideLayout", `../slideLayouts/slideLayout${titled ? 1 : 2}.xml`);
    const shapes = new Shapes({ address: (url) => link("hyperlink", url, true), image: (data) => link("image", picture(data)),
      film: (film) => ({ play: link(film.video ? "video" : "audio", filmPart(film)), file: link("http://schemas.microsoft.com/office/2007/relationships/media", filmPart(film)) }) }, font);
    const { background } = slide;
    const behind = background.kind === "picture" ? `<a:blipFill><a:blip r:embed="${link("image", picture(background.data))}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>` : fillXml(background);
    const tree = slide.items.map((item) => shapes.item(item)).join("");
    if (slide.notes.length) {
      link("notesSlide", `../notesSlides/notesSlide${index + 1}.xml`);
      part(`ppt/notesSlides/notesSlide${index + 1}.xml`, `${TYPE}notesSlide+xml`, notesPage(slide.notes), [["rId1", "notesMaster", "../notesMasters/notesMaster1.xml"], ["rId2", "slide", `../slides/slide${index + 1}.xml`]]);
    }
    part(`ppt/slides/slide${index + 1}.xml`, `${TYPE}slide+xml`,
      `${HEAD}<p:sld ${ALL}><p:cSld><p:bg><p:bgPr>${behind}<a:effectLst/></p:bgPr></p:bg><p:spTree>${ROOT}${tree}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${index ? transitionXml(slide.transition) : ""}${timingXml(shapes.moving, shapes.playing)}</p:sld>`, links);
  });

  const back: Rel = ["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"];
  part("ppt/slideLayouts/slideLayout1.xml", `${TYPE}slideLayout+xml`, layout("Title only", "titleOnly", TITLE), [back]);
  part("ppt/slideLayouts/slideLayout2.xml", `${TYPE}slideLayout+xml`, layout("Blank", "blank", ""), [back]);
  part("ppt/slideMasters/slideMaster1.xml", `${TYPE}slideMaster+xml`, master, [["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "slideLayout", "../slideLayouts/slideLayout2.xml"], ["rId3", "theme", "../theme/theme1.xml"]]);
  part("ppt/theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml", theme(font), []);
  if (noted) {
    part("ppt/notesMasters/notesMaster1.xml", `${TYPE}notesMaster+xml`, notesMaster, [["rId1", "theme", "../theme/theme2.xml"]]);
    part("ppt/theme/theme2.xml", "application/vnd.openxmlformats-officedocument.theme+xml", theme(font), []);
  }
  const before = slides.length + 1;
  const list: Rel[] = [["rId1", "slideMaster", "slideMasters/slideMaster1.xml"], ...slides.map((_, index): Rel => [`rId${index + 2}`, "slide", `slides/slide${index + 1}.xml`]),
    [`rId${before + 1}`, "presProps", "presProps.xml"], [`rId${before + 2}`, "viewProps", "viewProps.xml"], [`rId${before + 3}`, "theme", "theme/theme1.xml"], [`rId${before + 4}`, "tableStyles", "tableStyles.xml"]];
  if (noted) list.push([`rId${before + 5}`, "notesMaster", "notesMasters/notesMaster1.xml"]);
  part("ppt/presentation.xml", `${TYPE}presentation.main+xml`,
    `${HEAD}<p:presentation ${ALL} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>${noted ? `<p:notesMasterIdLst><p:notesMasterId r:id="rId${before + 5}"/></p:notesMasterIdLst>` : ""}`
    + `<p:sldIdLst>${slides.map((_, index) => `<p:sldId id="${256 + index}" r:id="rId${index + 2}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${WIDE}" cy="${HIGH}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle>${levels(1800)}</p:defaultTextStyle></p:presentation>`, list);
  part("ppt/presProps.xml", `${TYPE}presProps+xml`, `${HEAD}<p:presentationPr ${ALL}/>`, []);
  part("ppt/viewProps.xml", `${TYPE}viewProps+xml`, `${HEAD}<p:viewPr ${ALL}/>`, []);
  part("ppt/tableStyles.xml", `${TYPE}tableStyles+xml`, `${HEAD}<a:tblStyleLst ${A} def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`, []);
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  part("docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml", `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`, []);
  part("docProps/app.xml", "application/vnd.openxmlformats-officedocument.extended-properties+xml", `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Microsoft Office PowerPoint</Application><Slides>${slides.length}</Slides></Properties>`, []);

  const endings = [...new Set(media.map(({ path }) => path.split(".").at(-1)!))];
  const contents = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
    + `${endings.map((ending) => `<Default Extension="${ending}" ContentType="${typeOf(ending)}"/>`).join("")}${types.map(([path, type]) => `<Override PartName="/${path}" ContentType="${type}"/>`).join("")}</Types>`;
  return zip([
    { path: "[Content_Types].xml", data: contents },
    { path: "_rels/.rels", data: rels([["rId1", "officeDocument", "ppt/presentation.xml"], ["rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"], ["rId3", "extended-properties", "docProps/app.xml"]]) },
    ...files, ...media,
  ]);
}
