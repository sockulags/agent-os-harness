import { styleOf } from "./text";
import type { Rect } from "./model";

/** Draws parts of a slide that PowerPoint has no shape for. */
const SVG = "http://www.w3.org/2000/svg";
const SHARP = 3;
const LARGEST = 4096;

const LOOKS = ["fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray", "stroke-dashoffset", "stroke-linecap", "stroke-linejoin",
  "stroke-miterlimit", "opacity", "color", "display", "visibility", "stop-color", "stop-opacity", "clip-path", "clip-rule", "mask", "marker-start", "marker-mid", "marker-end",
  "paint-order", "vector-effect", "filter", "transform", "transform-origin", "transform-box", "font-family", "font-size", "font-weight", "font-style", "font-variant-numeric",
  "letter-spacing", "text-anchor", "dominant-baseline", "alignment-baseline", "text-decoration-line", "cx", "cy", "r", "rx", "ry", "x", "y", "width", "height", "d"];

const load = (address: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error("A picture on the slide cannot be read."));
  image.src = address;
});

const asAddress = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** Any picture the browser can show, as a PNG. Null where the browser keeps the pixels to itself. */
export async function png(address: string, width: number, height: number, sharp = SHARP): Promise<string | null> {
  const by = Math.min(sharp, LARGEST / width, LARGEST / height);
  try {
    const image = await load(address);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * by));
    canvas.height = Math.max(1, Math.round(height * by));
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

function copyLooks(from: Element, to: Element, names: Iterable<string>) {
  const style = styleOf(from);
  let text = "";
  for (const name of names) text += `${name}:${style.getPropertyValue(name)};`;
  to.setAttribute("style", text);
}

const pair = (from: Element, to: Element): [Element, Element][] => {
  const copies = to.querySelectorAll("*");
  return [[from, to], ...[...from.querySelectorAll("*")].map((node, index): [Element, Element] => [node, copies[index]!])];
};

/** A drawing on its own, with the colors and sizes that the deck's style gives it. */
export function svgText(node: SVGSVGElement, { w, h }: Rect, only: Element | null, hidden: Element[]): string {
  const copy = node.cloneNode(true) as SVGSVGElement;
  for (const [from, to] of pair(node, copy)) {
    copyLooks(from, to, LOOKS);
    if (hidden.includes(from)) to.setAttribute("style", "display:none");
    else if (only && !only.contains(from) && !from.closest("defs")) (to as SVGElement).style.visibility = "hidden";
    for (const { name } of [...to.attributes]) if (name === "class" || name.startsWith("data-")) to.removeAttribute(name);
  }
  // Parts that stand in another drawing on the page.
  const names = new Set([...copy.outerHTML.matchAll(/(?:url\((?:&quot;|["'])?#|href="#)([^)"'&]+)/g)].map(([, name]) => name!));
  for (const name of names) {
    const shared = copy.querySelector(`#${CSS.escape(name)}`) ? null : node.ownerDocument.getElementById(name);
    if (shared) copy.prepend(shared.cloneNode(true));
  }
  if (!copy.hasAttribute("viewBox")) copy.setAttribute("viewBox", `0 0 ${w} ${h}`);
  copy.setAttribute("xmlns", SVG);
  copy.setAttribute("width", String(w));
  copy.setAttribute("height", String(h));
  for (const name of ["display", "transform", "opacity", "filter", "clip-path", "mask", "x", "y", "width", "height"]) copy.style.removeProperty(name);
  return new XMLSerializer().serializeToString(copy);
}

export const svgPicture = (svg: string, { w, h }: Rect) => png(asAddress(svg), w, h);

/** Office draws plain shapes as Chrome does. Letters and effects it draws in its own way. */
export const simple = (node: Element) => !node.querySelector("text, foreignObject, filter, mask, image, use, clipPath, pattern, style, marker, symbol, svg")
  && ![node, ...node.querySelectorAll("*")].some((one) => { const { filter, mixBlendMode } = styleOf(one); return filter !== "none" || mixBlendMode !== "normal"; });

function fontFaces(page: Document) {
  let found = "";
  for (const sheet of page.styleSheets) for (const rule of sheet.cssRules) if (rule.cssText.startsWith("@font-face")) found += rule.cssText;
  return found;
}

/** Part of a page as a picture: the element with everything in it, or its own box alone. */
export async function drawn(node: HTMLElement, area: Rect, own: Rect, alone: boolean): Promise<string | null> {
  const copy = node.cloneNode(!alone) as HTMLElement;
  if (alone) copyLooks(node, copy, styleOf(node));
  else for (const [from, to] of pair(node, copy)) copyLooks(from, to, styleOf(from));
  const place = { position: "absolute", left: `${own.x - area.x}px`, top: `${own.y - area.y}px`, right: "auto", bottom: "auto", margin: "0", "box-sizing": "border-box", width: `${own.w}px`, height: `${own.h}px`, opacity: "1" };
  for (const [name, value] of Object.entries(place)) copy.style.setProperty(name, value);
  const page = node.ownerDocument.implementation.createHTMLDocument();
  const outer = page.createElement("div");
  outer.style.cssText = `position:relative;width:${area.w}px;height:${area.h}px;overflow:hidden`;
  const faces = page.createElement("style");
  faces.textContent = fontFaces(node.ownerDocument);
  outer.append(faces, page.adoptNode(copy));
  const inside = new XMLSerializer().serializeToString(outer);
  return png(asAddress(`<svg xmlns="${SVG}" width="${area.w}" height="${area.h}"><foreignObject width="100%" height="100%">${inside}</foreignObject></svg>`), area.w, area.h);
}

/** What `object-fit` shows of a picture: where it stands and which parts are cut away. */
export function fitted(box: Rect, natural: { w: number; h: number }, fit: string, position: string) {
  if (fit === "fill" || !natural.w || !natural.h) return { rect: box, crop: [0, 0, 0, 0] as [number, number, number, number] };
  const contain = Math.min(box.w / natural.w, box.h / natural.h);
  const by = fit === "cover" ? Math.max(box.w / natural.w, box.h / natural.h) : fit === "none" ? 1 : fit === "scale-down" ? Math.min(1, contain) : contain;
  const [w, h] = [natural.w * by, natural.h * by];
  const [across = "50%", down = "50%"] = position.split(" ");
  const place = (text: string, room: number) => text.endsWith("%") ? parseFloat(text) / 100 * room : parseFloat(text) || 0;
  return clipped({ x: box.x + place(across, box.w - w), y: box.y + place(down, box.h - h), w, h }, box);
}

/** Cuts what stands outside `by` away from a picture. */
export function clipped(rect: Rect, by: Rect) {
  const left = Math.max(0, by.x - rect.x);
  const top = Math.max(0, by.y - rect.y);
  const right = Math.max(0, rect.x + rect.w - by.x - by.w);
  const bottom = Math.max(0, rect.y + rect.h - by.y - by.h);
  return {
    rect: { x: rect.x + left, y: rect.y + top, w: Math.max(0, rect.w - left - right), h: Math.max(0, rect.h - top - bottom) },
    crop: [left / rect.w, top / rect.h, right / rect.w, bottom / rect.h] as [number, number, number, number],
  };
}
