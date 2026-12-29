import { parse, type DefaultTreeAdapterTypes as Tree } from "parse5";
import { Text } from "@codemirror/state";

import { difference, incoming, type Block } from "@/files/merge";
import { MEDIA, mediaSource, readyMedia } from "./media";
import { isNotes, readNotes, type Notes } from "./notes";
import { drawCharts } from "./chart-view";

export const WIDTH = 1280;
export const HEIGHT = 720;
/** Names an element in the drawn slide, so that it leads back to its place in the file. */
export const PLACE = "data-squad-place";
const SLIDE = "data-squad-slide";
const SHOWN = "data-squad-shown";
const NOTES = "data-squad-notes";

interface Run { from: number; to: number; value: string }
/** One element, counted from the start of its slide. */
export interface Place { from: number; to: number; inner: [number, number]; elements: number; texts: Run[] }
export interface Slide { from: number; to: number; source: string; title: string; places: Place[]; notes: Notes | null }
export interface Deck { source: string; page: Document; slides: Slide[]; design: string }

const isElement = (node: Tree.ChildNode): node is Tree.Element => "tagName" in node;
const words = (text: string) => text.replace(/\s+/g, " ").trim();

function sections(node: Tree.ParentNode, found: Tree.Element[] = []) {
  for (const child of node.childNodes) if (isElement(child)) {
    if (child.tagName === "section" && child.sourceCodeLocation?.endTag) found.push(child);
    else sections(child, found);
  }
  return found;
}

function readSlide(section: Tree.Element, source: string, marks: [number, string][]): Slide {
  const { startOffset: from, endOffset: to } = section.sourceCodeLocation!;
  const places: Place[] = [];
  const aside = section.childNodes.find(isNotes);
  // What the speaker says is no part of what the slide shows.
  if (aside) marks.push([aside.sourceCodeLocation!.startOffset + "<aside".length, ` ${NOTES}`]);
  const visit = (element: Tree.Element): Place => {
    const at = element.sourceCodeLocation;
    const place: Place = { from: 0, to: 0, inner: [0, 0], elements: 0, texts: [] };
    const name = at ? at.startOffset + 1 : 0;
    // The parser renames a few old tags, and those cannot carry a mark.
    if (at && source.slice(name, name + element.tagName.length).toLowerCase() === element.tagName.toLowerCase()) {
      marks.push([name + element.tagName.length, ` ${PLACE}="${places.length}"${element === section ? ` ${SLIDE}` : ""}`]);
      place.from = at.startOffset - from;
      place.to = at.endOffset - from;
      place.inner = [(at.startTag ?? at).endOffset - from, (at.endTag?.startOffset ?? at.endOffset) - from];
      places.push(place);
    }
    for (const child of element.childNodes) {
      if (child === aside) continue;
      if (isElement(child)) {
        const inside = visit(child);
        place.elements += inside.elements + 1;
        place.texts.push(...inside.texts);
      } else if (child.nodeName === "#text" && child.sourceCodeLocation && element.tagName !== "style") {
        const { startOffset, endOffset } = child.sourceCodeLocation;
        place.texts.push({ from: startOffset - from, to: endOffset - from, value: (child as Tree.TextNode).value });
      }
    }
    return place;
  };
  const { texts } = visit(section);
  const first = texts.find(({ value }) => words(value));
  return { from, to, source: source.slice(from, to), title: first ? words(first.value).slice(0, 80) : "", places, notes: aside ? readNotes(aside, from) : null };
}

/** Every top `<section>` is a slide. The file itself stays as it is: only the drawn copy gets marks. */
export function readDeck(source: string): Deck {
  const marks: [number, string][] = [];
  const slides = sections(parse(source, { sourceCodeLocationInfo: true })).map((section) => readSlide(section, source, marks));
  let drawn = "";
  let last = 0;
  for (const [at, text] of marks.sort(([a], [b]) => a - b)) {
    drawn += source.slice(last, at) + text;
    last = at;
  }
  const page = new DOMParser().parseFromString(drawn + source.slice(last), "text/html");
  for (const node of page.querySelectorAll("script, link, base, iframe, object, embed, meta[http-equiv]")) node.remove();
  for (const node of page.querySelectorAll("*")) for (const { name } of [...node.attributes]) if (/^on/i.test(name)) node.removeAttribute(name);
  let design = "";
  last = 0;
  for (const { from, to } of slides) {
    design += source.slice(last, from);
    last = to;
  }
  return { source, page, slides, design: design + source.slice(last) };
}

const FRAME = `html, body { display: block !important; width: ${WIDTH}px !important; height: ${HEIGHT}px !important; margin: 0 !important; padding: 0 !important; overflow: hidden !important; transform: none !important; }
[${SLIDE}] { box-sizing: border-box !important; width: ${WIDTH}px !important; height: ${HEIGHT}px !important; margin: 0 !important; overflow: hidden; }
[${SLIDE}]:not([${SHOWN}]) { display: none !important; }
[${NOTES}] { display: none !important; }
[data-squad-over] { outline: 2px solid rgb(20 184 166 / .55); outline-offset: 3px; cursor: default; }
[data-squad-picked], [contenteditable] { outline: 3px solid rgb(20 184 166); outline-offset: 3px; }
[data-squad-movable], [data-squad-movable] * { cursor: move; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-user-drag: none; -webkit-touch-callout: none; }
[data-squad-noted] { outline: 3px dashed rgb(20 184 166 / .8); outline-offset: 3px; }
[contenteditable], [contenteditable] * { cursor: text; touch-action: auto; user-select: text; -webkit-user-select: text; }
html[data-squad-drop]::after { content: ""; position: fixed; inset: 0; border: 8px solid rgb(20 184 166); pointer-events: none; }
${MEDIA}`;

/**
 * A deck is a file from the project, so nothing in it may run, load or send anything. The frame has
 * no `sandbox` for that: Safari then gives the app no clicks from it either.
 */
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'";

export function lockFrame(target: Document) {
  // An empty frame lays out as browsers did long ago, unlike the file on its own.
  if (target.compatMode !== "CSS1Compat") {
    target.open();
    target.write("<!doctype html><title>Slide</title>");
    target.close();
  }
  const policy = target.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = `${POLICY}; media-src ${mediaSource()}`;
  target.head.append(policy);
}

/** What is read already is shown at once, without a moment where the picture is gone. */
const read = new WeakMap<Promise<string>, string>();
export interface Sources { picture(path: string): Promise<string>; media(path: string): Promise<string>; plays: boolean }
/** A slide as it stands in the file, before it is drawn. */
export const sectionOf = (deck: Deck, index: number) => deck.page.querySelectorAll<HTMLElement>(`[${SLIDE}]`)[index] ?? null;

const shells = new WeakMap<Document, HTMLElement>();
/** The page with every slide empty. Copying them all for each one takes long in a long deck. */
function shell({ page }: Deck) {
  const known = shells.get(page);
  if (known) return known;
  const root = page.documentElement.cloneNode(true) as HTMLElement;
  for (const section of root.querySelectorAll(`[${SLIDE}]`)) section.replaceChildren();
  shells.set(page, root);
  return root;
}

/** Draws one slide in a frame. Its pictures come from the project's folder. */
export function drawSlide(target: Document, deck: Deck, index: number, { picture, media, plays }: Sources, css = ""): HTMLElement | null {
  // Nothing in the copy loads before it moves into the frame.
  const root = shell(deck).cloneNode(true) as HTMLElement;
  const slide = root.querySelectorAll<HTMLElement>(`[${SLIDE}]`)[index] ?? null;
  slide?.append(...sectionOf(deck, index)!.cloneNode(true).childNodes);
  slide?.setAttribute(SHOWN, "");
  const style = deck.page.createElement("style");
  style.textContent = FRAME + css;
  root.append(style);
  for (const image of root.querySelectorAll("img")) {
    image.removeAttribute("srcset");
    const path = image.getAttribute("src") ?? "";
    if (!path || /^data:/i.test(path)) continue;
    image.removeAttribute("src");
    if (/^[a-z][a-z\d+.-]*:|^\/\//i.test(path)) continue;
    // A missing picture leaves its place empty, with its alternative text.
    const loading = picture(path);
    const known = read.get(loading);
    if (known) image.setAttribute("src", known);
    else loading.then((address) => { read.set(loading, address); image.src = address; }, () => undefined);
  }
  readyMedia(root, media, picture, plays);
  const page = target.adoptNode(root);
  if (target.documentElement) target.replaceChild(page, target.documentElement);
  else target.append(page);
  if (slide) drawCharts(slide);
  return slide;
}

const INLINE = new Set(["A", "ABBR", "B", "BR", "CODE", "DEL", "EM", "I", "INS", "KBD", "MARK", "Q", "S", "SMALL", "SPAN", "STRONG", "SUB", "SUP", "TIME", "U"]);
const own = (node: Element) => [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent?.trim());

/** The whole piece of text around `node` that can be written in, or null. */
export function writable(node: Element): HTMLElement | null {
  let found: Element = node;
  while (INLINE.has(found.tagName) && found.parentElement && !found.parentElement.hasAttribute(SLIDE)
    && (own(found.parentElement) || INLINE.has(found.parentElement.tagName))) found = found.parentElement;
  if (found.namespaceURI !== "http://www.w3.org/1999/xhtml") return null;
  if (!found.textContent?.trim() || [...found.querySelectorAll("*")].some((child) => !INLINE.has(child.tagName))) return null;
  return found as HTMLElement;
}

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** The slide's source with what the user wrote in `node`. Words that did not change keep every byte. */
export function rewritten(slide: Slide, place: Place, node: Element): string {
  const { source } = slide;
  node.normalize();
  const walk = node.ownerDocument.createTreeWalker(node, 4);
  const texts: string[] = [];
  while (walk.nextNode()) texts.push(walk.currentNode.nodeValue ?? "");
  // A browser writes a space at the end of a line as one that does not break.
  const clean = (text: string, before = "") => before.includes("\u00a0") ? text : text.replaceAll("\u00a0", " ");
  if (texts.length === place.texts.length && node.querySelectorAll("*").length === place.elements) {
    let result = source;
    for (let index = texts.length - 1; index >= 0; index--) {
      const run = place.texts[index]!;
      const text = clean(texts[index]!, run.value);
      if (text !== run.value) result = result.slice(0, run.from) + escape(text) + result.slice(run.to);
    }
    return result;
  }
  const copy = node.cloneNode(true) as Element;
  for (const child of copy.querySelectorAll("*")) for (const { name } of [...child.attributes]) if (name.startsWith("data-squad-")) child.removeAttribute(name);
  return source.slice(0, place.inner[0]) + clean(copy.innerHTML.replaceAll("&nbsp;", "\u00a0"), source) + source.slice(place.inner[1]);
}

/** What the user wrote on a drawn slide, as changes to the file as it is now. */
export function slideEdit(slides: Slide[], index: number, drawn: Slide, edited: string) {
  const slide = slides[index]?.source === drawn.source ? slides[index]! : slides.find(({ source }) => source === drawn.source) ?? slides[index];
  if (!slide || edited === drawn.source) return null;
  const lines = (text: string) => Text.of(text.split("\n"));
  const base = lines(drawn.source);
  const changes: { from: number; to: number; insert: Text }[] = [];
  incoming(base, difference(base, lines(slide.source)), lines(edited))
    .iterChanges((from, to, _fromB, _toB, insert) => changes.push({ from: slide.from + from, to: slide.from + to, insert }));
  return changes;
}

/** The slide with its own lines, so that none is left empty when it goes. */
export function wholeLines(source: string, { from, to }: { from: number; to: number }) {
  const start = source.lastIndexOf("\n", from - 1) + 1;
  const end = source.indexOf("\n", to);
  const alone = !source.slice(start, from).trim() && !source.slice(to, end < 0 ? source.length : end).trim();
  return alone ? { from: start, to: end < 0 ? source.length : end + 1 } : { from, to };
}

/** What `slide` was before the changes, or null when it is new. */
export function slideBefore(slide: Slide, slides: Slide[], before: Slide[], blocks: readonly Block[]): Slide | null {
  let shift = 0;
  for (const block of blocks) {
    if (block.fromB <= slide.from && slide.from < block.toB) {
      const at = slides.filter(({ from }) => from >= block.fromB && from < slide.from).length;
      return before.filter(({ from }) => from >= block.fromA && from < block.toA)[at] ?? null;
    }
    if (block.toB <= slide.from) shift = block.toA - block.toB;
  }
  return before.find(({ from }) => from === slide.from + shift) ?? null;
}

export const touches = (slide: Slide, { fromB, toB }: Block) => fromB === toB ? fromB > slide.from && fromB < slide.to : fromB < slide.to && toB > slide.from;
