import { inflateRawSync } from "node:zlib";
import { afterEach, expect, it, vi } from "vitest";

import { colorOf, gradientOf, radiiOf, shadowOf } from "./css";
import { shape } from "./boxes";
import { placed, SQUARE, transformed, type Box, type Picture, type Run, type SlideModel } from "./model";
import { pptx } from "./package";
import { fitted } from "./picture";
import { crc, zip } from "./zip";

afterEach(() => { vi.unstubAllGlobals(); });

/** Reads an archive by its list at the end, as other programs do. */
function unzip(bytes: Uint8Array<ArrayBuffer>) {
  const view = new DataView(bytes.buffer);
  const text = (from: number, length: number) => new TextDecoder().decode(bytes.subarray(from, from + length));
  const files = new Map<string, string>();
  let at = view.getUint32(bytes.length - 6, true);
  for (let left = view.getUint16(bytes.length - 12, true); left; left--) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const [method, size, length, from] = [view.getUint16(at + 10, true), view.getUint32(at + 20, true), view.getUint16(at + 28, true), view.getUint32(at + 42, true)];
    const start = from + 30 + view.getUint16(from + 26, true);
    const packed = bytes.subarray(start, start + size);
    const plain = method === 8 ? new Uint8Array(inflateRawSync(packed)) : packed;
    expect(view.getUint32(at + 16, true)).toBe(crc(plain));
    files.set(text(at + 46, length), new TextDecoder().decode(plain));
    at += 46 + length;
  }
  return files;
}

const ink = { r: 23, g: 33, b: 29, a: 1 };
const run = (text: string, look: Partial<Run> = {}): Run => ({
  text, font: "Inter", size: 40, bold: false, italic: false, underline: false, strike: false, fill: { kind: "solid", color: ink },
  spacing: 0, caps: "none", raise: 0, link: null, mark: null, shadow: null, ...look,
});
const text = (runs: (Run | null)[], look: Partial<Box> = {}): Box => ({
  ...placed({ x: 88, y: 72, w: 400, h: 48 }, "Text"), kind: "box", fill: null, line: null, radii: SQUARE, shadow: null,
  body: { paragraphs: [{ runs, align: "l", rtl: false, margin: 0, indent: 0, level: 0, bullet: null, spacing: 1, before: 0, step: null }], insets: [0, 0, 0, 0], wrap: false, needs: 400, anchor: "t" }, ...look,
});
const picture = (data: string): Picture => ({ ...placed({ x: 0, y: 0, w: 100, h: 50 }, "Picture"), kind: "picture", data, svg: null, crop: [0.1, 0, 0.1, 0], radii: SQUARE, opacity: 0.5, shadow: null, plays: null });
const slide = (look: Partial<SlideModel>): SlideModel => ({ background: { kind: "solid", color: { ...ink, r: 255 } }, items: [], transition: "none", notes: [], ...look });
const PNG = "data:image/png;base64,iVBORw0KGgo=";

/** Every part of the package is well-formed and every relation leads somewhere. */
function sound(files: Map<string, string>) {
  for (const [path, content] of files) {
    if (!/\.(xml|rels)$/.test(path)) continue;
    expect(new DOMParser().parseFromString(content, "application/xml").querySelector("parsererror"), path).toBeNull();
    if (path.endsWith(".xml") && !path.startsWith("[")) expect(files.get("[Content_Types].xml")).toContain(`PartName="/${path}"`);
    if (!path.endsWith(".rels")) continue;
    const folder = path.replace(/_rels\/[^/]+$/, "");
    for (const [, target] of content.matchAll(/Target="([^"]+)"\/>/g)) expect(files.has(new URL(target!, `file:///${folder}`).pathname.slice(1)), `${path} → ${target}`).toBe(true);
  }
}

it("writes a zip that others can read", async () => {
  const files = unzip(await zip([{ path: "a.xml", data: "<a>å</a>" }, { path: "b/c.bin", data: new Uint8Array([1, 2, 3]) }]));
  expect(files.get("a.xml")).toBe("<a>å</a>");
  expect(files.get("b/c.bin")).toBe("\u0001\u0002\u0003");
  expect(crc(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
});

it("packs text, links, pictures and notes as parts that belong together", async () => {
  const files = unzip(await pptx([
    slide({ items: [{ ...text([run("Fish & <chips>", { bold: true, link: "https://example.com/?a=1&b=2" }), null, run("again")]), title: true }, picture(PNG), picture(PNG)], notes: ["Say hello", "Then wait"] }),
    slide({ transition: "push" }),
  ], "A & B"));
  sound(files);
  const first = files.get("ppt/slides/slide1.xml")!;
  expect(first).toContain("<a:t>Fish &amp; &lt;chips&gt;</a:t>");
  expect(first).toContain('<p:ph type="title"/>');
  expect(first).toContain('sz="3000" b="1"');
  expect(first).toContain('<a:srcRect l="10000" t="0" r="10000" b="0"/>');
  expect(first).not.toContain("p:transition");
  expect(files.get("ppt/slides/_rels/slide1.xml.rels")).toContain('Target="https://example.com/?a=1&amp;b=2" TargetMode="External"');
  expect([...files.keys()].filter((path) => path.startsWith("ppt/media/"))).toHaveLength(1);
  expect(files.get("ppt/notesSlides/notesSlide1.xml")).toContain("<a:t>Then wait</a:t>");
  expect(files.has("ppt/notesSlides/notesSlide2.xml")).toBe(false);
  expect(files.get("ppt/slides/slide2.xml")).toContain('<p:push dir="l"/>');
});

it("leaves notes out of a deck that has none", async () => {
  const files = unzip(await pptx([slide({})], ""));
  sound(files);
  expect([...files.keys()].some((path) => path.includes("notes"))).toBe(false);
});

it("brings things in on the clicks of the deck, and names what glides", async () => {
  const step = (order: number, enter = "fade") => ({ order, enter });
  const list = text([run("one")]);
  list.body!.paragraphs.push({ ...list.body!.paragraphs[0]!, step: step(5) });
  const files = unzip(await pptx([slide({}), slide({
    transition: "morph",
    items: [{ ...text([run("a")]), step: step(1, "rise") }, { ...picture(PNG), step: step(1) }, { ...shape({ x: 0, y: 0, w: 9, h: 9 }, { fill: { kind: "solid", color: ink } }), step: step(3, "zoom") }, list, { ...text([run("b")]), morph: "price" }],
  })], ""));
  sound(files);
  const xml = files.get("ppt/slides/slide2.xml")!;
  expect(xml.match(/<p:cond delay="indefinite"\/>/g)).toHaveLength(3);
  expect(xml.match(/nodeType="clickEffect"/g)).toHaveLength(3);
  expect(xml.match(/nodeType="withEffect"/g)).toHaveLength(1);
  expect(xml).toContain('<p:spTgt spid="5"><p:txEl><p:pRg st="1" end="1"/></p:txEl></p:spTgt>');
  expect(xml).toContain('<p:bldP spid="5" grpId="0" build="p"/>');
  expect(xml).toContain('name="!!price"');
  expect(xml).toContain('<p159:morph option="byObject"/>');
  expect(xml).toContain('<mc:Fallback><p:transition spd="slow"><p:fade/></p:transition></mc:Fallback>');
  expect(xml.indexOf("p:clrMapOvr")).toBeLessThan(xml.indexOf("p:transition"));
  expect(xml.indexOf("p:transition")).toBeLessThan(xml.indexOf("<p:timing>"));
  const ids = [...xml.matchAll(/<p:cTn id="(\d+)"/g)].map(([, id]) => id);
  expect(new Set(ids).size).toBe(ids.length);
});

it("reads the colors, gradients and shadows of a style", () => {
  expect(colorOf("rgba(1, 2, 3, 0.5)")).toEqual({ r: 1, g: 2, b: 3, a: 0.5 });
  expect(colorOf("rgb(1 2 3 / 50%)").a).toBe(0.5);
  const size = { w: 200, h: 100 };
  expect(gradientOf("linear-gradient(to right, rgb(0, 0, 0), rgb(10, 10, 10) 50%, rgb(20, 20, 20))", size)).toMatchObject({ kind: "linear", angle: 90, stops: [[0, { r: 0 }], [0.5, { r: 10 }], [1, { r: 20 }]] });
  expect(gradientOf("linear-gradient(rgb(0, 0, 0) -100%, rgb(100, 0, 0) 100%)", size)).toMatchObject({ angle: 180, stops: [[0, { r: 50 }], [1, { r: 100 }]] });
  expect(gradientOf("radial-gradient(circle at 30% 40%, rgb(0, 0, 0), rgb(9, 9, 9))", size)).toMatchObject({ kind: "radial", x: 0.3, y: 0.4 });
  for (const other of ["conic-gradient(rgb(0, 0, 0), rgb(9, 9, 9))", "radial-gradient(40px, rgb(0, 0, 0), rgb(9, 9, 9))", 'url("a.png")']) expect(gradientOf(other, size)).toBeNull();
  expect(shadowOf("rgba(0, 0, 0, 0.1) 0px 1px 2px 0px, rgba(0, 0, 0, 0.2) 0px 10px 30px 0px")).toMatchObject({ y: 10, blur: 30, color: { a: 0.2 } });
  expect(shadowOf("rgb(0, 0, 0) 0px 0px 0px 3px")).toBeNull();
  const box = document.createElement("div");
  box.style.borderRadius = "999px";
  expect(radiiOf(box.style, size)).toEqual([50, 50, 50, 50]);
});

it("cuts a picture as object-fit does", () => {
  const box = { x: 10, y: 10, w: 100, h: 100 };
  expect(fitted(box, { w: 400, h: 200 }, "cover", "100% 50%")).toEqual({ rect: box, crop: [0.5, 0, 0, 0] });
  expect(fitted(box, { w: 400, h: 200 }, "contain", "50% 50%")).toEqual({ rect: { x: 10, y: 35, w: 100, h: 50 }, crop: [0, 0, 0, 0] });
});

it("turns what was measured upright, with its text", () => {
  const item = transformed(text([run("a")]), { angle: 90, scale: 2, at: (x, y) => [x + 10, y] });
  expect(item).toMatchObject({ rot: 90, w: 800, h: 96, x: 88 + 200 + 10 - 400 });
  expect(item.body!.paragraphs[0]!.runs[0]!.size).toBe(80);
});

it("plays a film with its slide or its step", async () => {
  const film = (ending: string, video: boolean) => ({ bytes: new Uint8Array([1, 2]), ending, video, poster: null, milliseconds: 2500 });
  const both = film("mp4", true);
  const files = unzip(await pptx([slide({ items: [
    { ...picture(PNG), plays: { film: both, order: 0, loud: false, again: false } }, { ...picture(PNG), plays: { film: film("mp3", false), order: 2, loud: true, again: true } },
    { ...picture(PNG), plays: { film: both, order: 2, loud: true, again: false } }, { ...text([run("a")]), step: { order: 1, enter: "fade" } },
  ] })], ""));
  sound(files);
  expect([...files.keys()].filter((path) => path.startsWith("ppt/media/media"))).toEqual(["ppt/media/media1.mp4", "ppt/media/media2.mp3"]);
  expect(files.get("[Content_Types].xml")).toContain('Extension="mp3" ContentType="audio/mpeg"');
  const xml = files.get("ppt/slides/slide1.xml")!;
  expect(xml.match(/<a:videoFile /g)).toHaveLength(2);
  expect(xml.match(/nodeType="(after|click|with)Effect"/g)).toEqual(['nodeType="afterEffect"', 'nodeType="clickEffect"', 'nodeType="clickEffect"', 'nodeType="withEffect"']);
  expect(xml.match(/ mute="1"/g)).toHaveLength(1);
  expect(xml).toMatch(/<p:audio><p:cMediaNode vol="80000"><p:cTn id="\d+" repeatCount="indefinite" fill="hold"/);
  const ids = [...xml.matchAll(/<p:cTn id="(\d+)"/g)].map(([, id]) => id);
  expect(new Set(ids).size).toBe(ids.length);
});
