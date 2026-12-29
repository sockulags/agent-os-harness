import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { partnerTalk, samplePptx, sampleRel, sampleShape, sampleSteps, type SampleSlide } from "@/fixtures/sample-pptx";
import { convert } from "./convert";

const run = async (data: Uint8Array) => {
  const made = await convert(data, { title: "Talk", folder: "talk-media" }, () => undefined);
  const page = new DOMParser().parseFromString(made.html, "text/html");
  return { ...made, page, slides: [...page.querySelectorAll<HTMLElement>("section")], css: page.querySelector("style")!.textContent };
};
const deck = (slides: SampleSlide[], more?: Record<string, string | Uint8Array>, size?: number[]) => run(samplePptx(slides, more, size));
const one = async (shapes: string, slide: Partial<SampleSlide> = {}, more?: Record<string, string | Uint8Array>) => {
  const made = await deck([{ shapes, ...slide }], more);
  return { ...made, slide: made.slides[0]! };
};
const AT = "1219200 685800 2438400 1371600";
const rect = (more = "") => `<a:prstGeom prst="rect"/>${more}`;
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (char) => char.charCodeAt(0));
const picture = (more = "", id = "rId5") => `<p:pic><p:nvPicPr><p:cNvPr id="7" name="Picture 6" descr="A shop"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${id}"/>${more}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="1219200" y="685800"/><a:ext cx="2438400" cy="1371600"/></a:xfrm>${rect()}</p:spPr></p:pic>`;
const frame = (inner: string, uri: string) => `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="8" name="Frame"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="1219200" y="685800"/><a:ext cx="6096000" cy="2743200"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/${uri}">${inner}</a:graphicData></a:graphic></p:graphicFrame>`;

it("brings film and sound with their first picture", async () => {
  const film = (kind: string, rel: string) => picture().replace("<p:nvPr/>", `<p:nvPr><a:${kind}File r:link="${rel}"/></p:nvPr>`);
  const rels = sampleRel("rId5", "image", "../media/image1.png") + sampleRel("rId6", "video", "../media/media1.mp4") + sampleRel("rId7", "audio", "../media/media2.mp3") + sampleRel("rId8", "video", "../media/media3.wmv");
  const files = { "ppt/media/image1.png": PNG, "ppt/media/media1.mp4": PNG, "ppt/media/media2.mp3": PNG, "ppt/media/media3.wmv": PNG };
  const { slide, media, missed } = await one(film("video", "rId6") + film("audio", "rId7") + film("video", "rId8"), { rels }, files);
  const video = slide.querySelector("video")!;
  expect(["src", "poster", "data-sound", "aria-label"].map((name) => video.getAttribute(name))).toEqual(["talk-media/media2.mp4", "talk-media/image1.png", "", "A shop"]);
  expect(slide.querySelector("audio[controls]")!.getAttribute("src")).toBe("talk-media/media3.mp3");
  expect(media.map(({ name }) => name)).toEqual(["image1.png", "media2.mp4", "media3.mp3"]);
  expect(slide.querySelectorAll("img")).toHaveLength(1);
  expect(missed).toEqual(["Film, of which the still picture came along (slide 1)"]);
});

describe("the design of a file", () => {
  it("becomes slides with headings, lists, notes and steps", async () => {
    const { slides, css, page, missed } = await run(partnerTalk());
    expect(slides).toHaveLength(3);
    expect(slides[0]!.querySelector("h1")?.textContent).toBe("A shop that opens in one day");
    expect(slides[1]!.querySelector("h2")?.textContent).toBe("What a partner gets");
    const items = [...slides[1]!.querySelectorAll("ul.body > li")];
    expect(items.map(({ textContent }) => textContent)).toEqual(["Their own shop", "Our checkout and stock", "Help by phone"]);
    expect(items.map((item) => item.getAttribute("data-step"))).toEqual(["1", "2", "3"]);
    expect([...slides[0]!.querySelectorAll("aside[data-notes] p")].map(({ textContent }) => textContent)).toEqual(["Welcome everyone.", "Say who is in the room."]);
    expect(slides[1]!.dataset.transition ?? page.body.dataset.transition).toBe("fade");
    expect(css).toContain("--accent-1: #1f6f54;");
    expect(css).toContain("--heading-font: Georgia");
    expect(missed).toEqual(["Objects from other programs (slide 3)"]);
  });

  it("keeps what layouts share in classes, so that a slide only says what is its own", async () => {
    const { slide } = await one(sampleShape(2, "Plan", { mark: 'type="title"' }));
    const title = slide.querySelector("h1")!;
    expect(title.className).toBe("title");
    expect(title.getAttribute("style")).toBe("left: 88px; top: 48px; width: 1104px; height: 120px");
  });

  it("puts an older 4:3 slide in the middle", async () => {
    const { slides } = await deck([{ shapes: sampleShape(5, "Box", { at: "0 0 9144000 6858000", look: rect() }) }], {}, [9144000, 6858000]);
    const { left, top, width, height } = slides[0]!.querySelector<HTMLElement>(".text")!.style;
    expect([left, parseFloat(top), width, height]).toEqual(["160px", 0, "960px", "720px"]);
  });

  it("finds a color through the theme and changes it as the file says", async () => {
    const color = (inner: string) => `<a:solidFill>${inner}</a:solidFill>`;
    const { slide } = await one([
      '<a:schemeClr val="accent2"/>', '<a:srgbClr val="FF0000"><a:alpha val="50000"/></a:srgbClr>', '<a:schemeClr val="accent2"><a:lumMod val="50000"/></a:schemeClr>',
    ].map((inner, at) => sampleShape(4 + at, "x", { at: AT, look: rect(color(inner)) })).join(""));
    const [plain, clear, dark] = [...slide.querySelectorAll(".text")].map((box) => box.getAttribute("style")!);
    expect(plain).toContain("background: var(--accent-2)");
    expect(clear).toContain("background: rgb(255 0 0 / 0.5)");
    expect(dark).toMatch(/background: #7[0-9a-f]4[0-9a-f]1[0-9a-f]/);
  });
});

describe("text", () => {
  const text = (inner: string) => one(sampleShape(3, inner, { at: AT }));

  it("keeps bold, italic, links and size, and puts together what Office split", async () => {
    const { slide } = await one(sampleShape(3, `<a:p><a:r><a:rPr/><a:t>We </a:t></a:r><a:r><a:rPr/><a:t>open </a:t></a:r><a:r><a:rPr b="1"/><a:t>now</a:t></a:r><a:r><a:rPr i="1"/><a:t> or</a:t></a:r><a:r><a:rPr><a:hlinkClick r:id="rId7"/></a:rPr><a:t> later</a:t></a:r></a:p>`, { at: AT }), { rels: sampleRel("rId7", "hyperlink", "https://example.com/a?b=1&amp;c=2", ' TargetMode="External"') });
    const box = slide.querySelector(".text")!;
    expect(box.textContent).toBe("We open now or later");
    expect(box.querySelector("strong")?.textContent).toBe("now");
    expect(box.querySelector("em")?.textContent.trim()).toBe("or");
    expect(box.querySelector("a")?.getAttribute("href")).toBe("https://example.com/a?b=1&c=2");
  });

  it("numbers a list from where the file starts it", async () => {
    const line = (words: string) => `<a:p><a:pPr marL="342900" indent="-342900"><a:buAutoNum type="romanUcPeriod" startAt="4"/></a:pPr><a:r><a:t>${words}</a:t></a:r></a:p>`;
    const { slide } = await text(line("Four") + line("Five"));
    const list = slide.querySelector("ol")!;
    expect(list.children).toHaveLength(2);
    expect(list.getAttribute("style")).toContain("counter-reset: n 3");
    expect(list.getAttribute("style")).toContain("upper-roman");
  });

  it("does not keep the lines of the file itself where spaces count", async () => {
    const line = "<a:p><a:r><a:t>From:\t2012</a:t></a:r></a:p>";
    const { slide } = await text(line + line);
    expect(slide.querySelector("div.text")!.getAttribute("style")).not.toContain("white-space");
    expect(slide.querySelector("div.text p")!.getAttribute("style")).toContain("white-space: pre-wrap");
  });
});

describe("things on a slide", () => {
  it("brings a picture as a file and cuts it", async () => {
    const { slide, media } = await one(picture('<a:srcRect l="25000" r="25000"/>'), { rels: sampleRel("rId5", "image", "../media/image1.png") }, { "ppt/media/image1.png": PNG });
    expect(media.map(({ name }) => name)).toEqual(["image1.png"]);
    expect(media[0]!.bytes).toEqual(PNG);
    const image = slide.querySelector<HTMLImageElement>(".crop > img")!;
    expect([image.getAttribute("src"), image.alt]).toEqual(["talk-media/image1.png", "A shop"]);
    expect([image.style.left, image.style.width]).toEqual(["-128px", "512px"]);
  });

  it("never asks for a picture from the web", async () => {
    const { html, media, missed } = await one(picture(), { rels: sampleRel("rId5", "image", "https://example.com/track.png", ' TargetMode="External"') });
    expect(html).not.toContain("example.com");
    expect(media).toEqual([]);
    expect(missed).toHaveLength(1);
  });

  it("makes a table with a header row and joined cells", async () => {
    const cell = (words: string, attrs = "") => `<a:tc ${attrs}><a:txBody><a:bodyPr/><a:p><a:r><a:t>${words}</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc>`;
    const { slide } = await one(frame(`<a:tbl><a:tblPr firstRow="1"/><a:tblGrid><a:gridCol w="3048000"/><a:gridCol w="3048000"/></a:tblGrid><a:tr h="370840">${cell("Both", 'gridSpan="2"')}${cell("", 'hMerge="1"')}</a:tr><a:tr h="370840">${cell("Norway")}${cell("12 January")}</a:tr></a:tbl>`, "table"));
    const rows = [...slide.querySelectorAll("tr")].map((row) => [...row.children].map((one) => `${one.localName}${one.getAttribute("colspan") ?? ""} ${one.textContent.trim()}`));
    expect(rows).toEqual([["th2 Both"], ["td Norway", "td 12 January"]]);
  });

  it("draws a chart from its kept numbers, and says so when it cannot", async () => {
    const points = (list: (string | number)[]) => `<c:ptCount val="${list.length}"/>${list.map((v, at) => `<c:pt idx="${at}"><c:v>${v}</c:v></c:pt>`).join("")}`;
    const chart = (kind: string) => `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:plotArea><c:${kind}><c:barDir val="col"/><c:ser><c:idx val="0"/><c:tx><c:strRef><c:strCache>${points(["Orders"])}</c:strCache></c:strRef></c:tx><c:cat><c:strRef><c:strCache>${points(["Q1", "Q2"])}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:numCache>${points([10, 20])}</c:numCache></c:numRef></c:val></c:ser><c:axId val="1"/><c:axId val="2"/></c:${kind}><c:catAx><c:axId val="1"/><c:axPos val="b"/></c:catAx><c:valAx><c:axId val="2"/><c:axPos val="l"/></c:valAx></c:plotArea></c:chart></c:chartSpace>`;
    const made = (kind: string) => one(frame('<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId5"/>', "chart"), { rels: sampleRel("rId5", "chart", "../charts/chart1.xml") }, { "ppt/charts/chart1.xml": chart(kind) });
    const { slide, missed } = await made("barChart");
    const [low, high] = [...slide.querySelectorAll("svg.chart rect")].map((bar) => Number(bar.getAttribute("height")));
    expect(high! / low!).toBeCloseTo(2, 1);
    expect([...slide.querySelectorAll("svg.chart text")].map(({ textContent }) => textContent)).toEqual(expect.arrayContaining(["Q1", "Q2", "Orders"]));
    expect(missed).toEqual([]);
    const radar = await made("radarChart");
    expect(radar.slide.querySelector(".missing")).not.toBeNull();
    expect(radar.missed.join()).toMatch(/^Charts of a kind other than .* \(slide 1\)$/);
  });

  it("moves what two slides share by a morph", async () => {
    const box = (x: number) => sampleShape(5, "Shop", { at: `${x} 685800 2438400 1371600`, look: rect(), name: "!!Shop" });
    const morph = '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:p159="http://schemas.microsoft.com/office/powerpoint/2015/09/main" Requires="p159"><p:transition><p159:morph option="byObject"/></p:transition></mc:Choice><mc:Fallback><p:transition><p:fade/></p:transition></mc:Fallback></mc:AlternateContent>';
    const { slides } = await deck([{ shapes: box(0) }, { shapes: box(4000000), after: morph }]);
    expect(slides[1]!.dataset.transition).toBe("morph");
    const keys = slides.map((slide) => slide.querySelector<HTMLElement>("[data-morph]")?.dataset.morph);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it("leaves a step out when its shape is not there", async () => {
    const { slide } = await one(sampleShape(3, "Here", { at: AT }), { after: sampleSteps("99", [0]) });
    expect(slide.querySelector("[data-step]")).toBeNull();
  });
});

describe("a file that means harm", () => {
  it("only ever becomes words", async () => {
    const bad = "&lt;/p&gt;&lt;script&gt;alert(1)&lt;/script&gt;";
    const font = "x&quot;;} &lt;/style&gt;&lt;img src=x onerror=alert(1)&gt;";
    const { html, page, slides } = await deck([{
      shapes: sampleShape(3, `<a:p><a:r><a:rPr><a:latin typeface="${font}"/><a:hlinkClick r:id="rId7"/></a:rPr><a:t>${bad}</a:t></a:r></a:p>`, { at: AT, name: font })
        + sampleShape(4, `<a:p><a:pPr marL="1" indent="0"><a:buChar char="&quot;;}&lt;/style&gt;"/></a:pPr><a:r><a:t>Item</a:t></a:r></a:p>`, { at: AT }),
      rels: sampleRel("rId7", "hyperlink", "javascript:alert(1)", ' TargetMode="External"'), notes: bad,
    }]);
    expect(slides).toHaveLength(1);
    expect(page.querySelectorAll("script, style")).toHaveLength(1);
    expect(page.querySelector("img, [onerror]")).toBeNull();
    expect(html).not.toContain("javascript:");
    expect(slides[0]!.textContent).toContain("</p><script>alert(1)</script>");
  });

  it("is refused when it is damaged, empty or uses a document type", async () => {
    await expect(run(strToU8("not a zip"))).rejects.toThrow("This PowerPoint file cannot be read.");
    await expect(run(zipSync({ "a.txt": strToU8("x") }))).rejects.toThrow("This PowerPoint file cannot be read.");
    await expect(deck([])).rejects.toThrow("There are no slides in this PowerPoint file.");
    const doctype = '<!DOCTYPE x [<!ENTITY a "aaaa">]><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>';
    await expect(deck([{ shapes: "" }], { "ppt/presentation.xml": doctype })).rejects.toThrow();
  });

  it("is refused when a part unpacks to too much", async () => {
    await expect(deck([{ shapes: "" }], { "ppt/theme/theme1.xml": new Uint8Array(25 * 1024 * 1024) })).rejects.toThrow("too large to read");
  });
});
