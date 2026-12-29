import { strToU8, zipSync } from "fflate";

const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const NAMES = `xmlns:a="${A}" xmlns:r="${R}" xmlns:p="${P}"`;
const EMPTY = `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>`;
const fill = (color: string) => `<a:solidFill><a:schemeClr val="${color}"/></a:solidFill>`;

/** One slide for `samplePptx`: what is on it, and what stands around that in its file. */
export interface SampleSlide { shapes: string; layout?: 1 | 2; attrs?: string; back?: string; after?: string; rels?: string; notes?: string }

/** A box with text, or a placeholder when `mark` says which. */
export function sampleShape(id: number, words: string, { mark = "", at = "", look = "", name = `Shape ${id}`, body = "<a:bodyPr/>", style = "" }: { mark?: string; at?: string; look?: string; name?: string; body?: string; style?: string } = {}) {
  const [x, y, w, h] = at.split(" ");
  const place = at ? `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm>` : "";
  const text = words.startsWith("<") ? words : words.split("\n").map((line) => `<a:p><a:r><a:rPr lang="en-US"/><a:t>${line}</a:t></a:r></a:p>`).join("");
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr>${mark && `<p:ph ${mark}/>`}</p:nvPr></p:nvSpPr><p:spPr>${place}${look}</p:spPr>${style}<p:txBody>${body}<a:lstStyle/>${text}</p:txBody></p:sp>`;
}

const level = (at: number, size: number, bullet: string, more = "") => `<a:lvl${at}pPr marL="${at * 342900}" indent="-342900"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPts val="1000"/></a:spcBef>${bullet}<a:defRPr sz="${size}"${more}>${fill("tx1")}<a:latin typeface="+mn-lt"/></a:defRPr></a:lvl${at}pPr>`;
const THEME = `<a:theme xmlns:a="${A}" name="Sample"><a:themeElements><a:clrScheme name="Sample"><a:dk1><a:sysClr val="windowText" lastClr="17211D"/></a:dk1><a:lt1><a:srgbClr val="F6F4EE"/></a:lt1><a:dk2><a:srgbClr val="1F6F54"/></a:dk2><a:lt2><a:srgbClr val="E4EFE8"/></a:lt2>${["1F6F54", "D98E32", "4F6FB0", "B4483C", "7A5BA0", "4C9AA8"].map((color, at) => `<a:accent${at + 1}><a:srgbClr val="${color}"/></a:accent${at + 1}>`).join("")}<a:hlink><a:srgbClr val="1F5FBF"/></a:hlink><a:folHlink><a:srgbClr val="7A5BA0"/></a:folHlink></a:clrScheme><a:fontScheme name="Sample"><a:majorFont><a:latin typeface="Georgia"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme><a:fmtScheme name="Sample"><a:fillStyleLst>${fill("phClr").repeat(3)}</a:fillStyleLst><a:lnStyleLst><a:ln w="12700">${fill("phClr")}</a:ln></a:lnStyleLst><a:effectStyleLst/><a:bgFillStyleLst>${fill("phClr").repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
const TITLE = sampleShape(2, "Title", { mark: 'type="title"', at: "838200 457200 10515600 1143000", body: '<a:bodyPr anchor="ctr"/>' });
const BODY = sampleShape(3, "Text", { mark: 'type="body" idx="1"', at: "838200 1825625 10515600 4351338" });
const BAR = sampleShape(9, "<a:p/>", { name: "Bar", at: "0 0 12192000 114300", look: `<a:prstGeom prst="rect"/>${fill("accent1")}` });
const rels = (list: string) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list}</Relationships>`;
export const sampleRel = (id: string, type: string, target: string, more = "") => `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"${more}/>`;

/** A small but whole PowerPoint file, for the preview in a browser and for tests. */
export function samplePptx(slides: SampleSlide[], more: Record<string, string | Uint8Array> = {}, size = [12192000, 6858000]): Uint8Array {
  const parts: Record<string, string | Uint8Array> = {
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/></Types>`,
    "_rels/.rels": rels(sampleRel("rId1", "officeDocument", "ppt/presentation.xml")),
    "ppt/presentation.xml": `<p:presentation ${NAMES}><p:sldIdLst>${slides.map((_, at) => `<p:sldId id="${256 + at}" r:id="rId${at + 10}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${size[0]}" cy="${size[1]}"/><p:defaultTextStyle><a:lvl1pPr><a:defRPr sz="1800">${fill("tx1")}<a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:defaultTextStyle></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": rels(slides.map((_, at) => sampleRel(`rId${at + 10}`, "slide", `slides/slide${at + 1}.xml`)).join("")),
    "ppt/theme/theme1.xml": THEME,
    "ppt/slideMasters/slideMaster1.xml": `<p:sldMaster ${NAMES}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${EMPTY}${BAR}${TITLE}${BODY}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4400">${fill("tx2")}<a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>${level(1, 2800, '<a:buFont typeface="Arial"/><a:buChar char="•"/>')}${level(2, 2400, '<a:buFont typeface="Arial"/><a:buChar char="–"/>')}</p:bodyStyle><p:otherStyle/></p:txStyles></p:sldMaster>`,
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": rels(sampleRel("rId1", "theme", "../theme/theme1.xml")),
    "ppt/slideLayouts/slideLayout1.xml": `<p:sldLayout ${NAMES} type="title"><p:cSld name="Title Slide"><p:bg><p:bgPr>${fill("tx2")}</p:bgPr></p:bg><p:spTree>${EMPTY}${sampleShape(2, "<a:p/>", { mark: 'type="ctrTitle"', at: "1524000 1122363 9144000 2387600", body: '<a:bodyPr anchor="b"/>' }).replace("<a:lstStyle/>", `<a:lstStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="6000">${fill("bg1")}</a:defRPr></a:lvl1pPr></a:lstStyle>`)}${sampleShape(3, "<a:p/>", { mark: 'type="subTitle" idx="1"', at: "1524000 3602038 9144000 1655762" }).replace("<a:lstStyle/>", `<a:lstStyle><a:lvl1pPr marL="0" indent="0" algn="ctr"><a:buNone/><a:defRPr sz="2400">${fill("bg2")}</a:defRPr></a:lvl1pPr></a:lstStyle>`)}</p:spTree></p:cSld></p:sldLayout>`,
    "ppt/slideLayouts/slideLayout2.xml": `<p:sldLayout ${NAMES} type="obj"><p:cSld name="Title and Content"><p:spTree>${EMPTY}${sampleShape(2, "<a:p/>", { mark: 'type="title"' })}${sampleShape(3, "<a:p/>", { mark: 'idx="1"' })}</p:spTree></p:cSld></p:sldLayout>`,
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels": rels(sampleRel("rId1", "slideMaster", "../slideMasters/slideMaster1.xml")),
    "ppt/slideLayouts/_rels/slideLayout2.xml.rels": rels(sampleRel("rId1", "slideMaster", "../slideMasters/slideMaster1.xml")),
    ...more,
  };
  slides.forEach(({ shapes, layout = 2, attrs = "", back = "", after = "", rels: own = "", notes }, at) => {
    parts[`ppt/slides/slide${at + 1}.xml`] = `<p:sld ${NAMES} ${attrs}><p:cSld>${back}<p:spTree>${EMPTY}${shapes}</p:spTree></p:cSld>${after}</p:sld>`;
    parts[`ppt/slides/_rels/slide${at + 1}.xml.rels`] = rels(sampleRel("rId1", "slideLayout", `../slideLayouts/slideLayout${layout}.xml`) + (notes ? sampleRel("rId2", "notesSlide", `../notesSlides/notesSlide${at + 1}.xml`) : "") + own);
    if (notes) parts[`ppt/notesSlides/notesSlide${at + 1}.xml`] = `<p:notes ${NAMES}><p:cSld><p:spTree>${EMPTY}${sampleShape(2, notes, { mark: 'type="body" idx="1"' })}</p:spTree></p:cSld></p:notes>`;
  });
  return zipSync(Object.fromEntries(Object.entries(parts).map(([name, part]) => [name, typeof part === "string" ? strToU8(part) : part])));
}

const step = (id: string, line: number) => `<p:par><p:cTn id="${line * 10}"><p:childTnLst><p:par><p:cTn id="${line * 10 + 1}"><p:childTnLst><p:par><p:cTn id="${line * 10 + 2}" presetID="10" presetClass="entr" nodeType="clickEffect"><p:childTnLst><p:set><p:cBhvr><p:cTn id="${line * 10 + 3}"/><p:tgtEl><p:spTgt spid="${id}"><p:txEl><p:pRg st="${line}" end="${line}"/></p:txEl></p:spTgt></p:tgtEl></p:cBhvr></p:set></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`;
export const sampleSteps = (id: string, lines: number[]) => `<p:timing><p:tnLst><p:par><p:cTn id="1" nodeType="tmRoot"><p:childTnLst><p:seq><p:cTn id="2" nodeType="mainSeq"><p:childTnLst>${lines.map((line) => step(id, line)).join("")}</p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`;

export const partnerTalk = () => samplePptx([
  { layout: 1, shapes: sampleShape(2, "A shop that opens in one day", { mark: 'type="ctrTitle"' }) + sampleShape(3, "For our partners in Norway", { mark: 'type="subTitle" idx="1"' }), notes: "Welcome everyone.\nSay who is in the room." },
  { shapes: sampleShape(2, "What a partner gets", { mark: 'type="title"' }) + sampleShape(3, "Their own shop\nOur checkout and stock\nHelp by phone", { mark: 'idx="1"' }), after: `<p:transition><p:fade/></p:transition>${sampleSteps("3", [0, 1, 2])}` },
  { shapes: sampleShape(2, "Three steps", { mark: 'type="title"' }) + ["Sign", "Set up", "Open"].map((word, at) => sampleShape(4 + at, word, { at: `${838200 + at * 3600000} 2400000 3300000 1600000`, look: `<a:prstGeom prst="${at < 2 ? "homePlate" : "roundRect"}"/>${fill(`accent${at + 1}`)}`, body: '<a:bodyPr anchor="ctr"/>' }).replace("<a:p>", '<a:p><a:pPr algn="ctr"/>').replace("<a:rPr lang=\"en-US\"/>", `<a:rPr lang="en-US" sz="2800" b="1">${fill("bg1")}</a:rPr>`)).join("") + `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="20" name="Old object"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="838200" y="4600000"/><a:ext cx="3300000" cy="1200000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/presentationml/2006/ole"/></a:graphic></p:graphicFrame>` },
]);
