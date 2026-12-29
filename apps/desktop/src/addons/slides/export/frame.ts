import { drawSlide, HEIGHT, lockFrame, WIDTH, type Deck } from "../deck";
import { GONE, SOUND } from "../media";
import { standStill } from "../motion";
import type { Files, Film } from "./sources";
import { styleOf } from "./text";

const EXPORTED = `[data-squad-before]::before, [data-squad-after]::after { content: none !important; } * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }`;
/** What a browser works out from the layout. Copied, it would only freeze a rounded number. */
const LAYOUT = /^(width|height|(min-|max-)?(inline|block)-size|perspective-origin|transform-origin|(-webkit-)?(logical-|mask|locale).*)$/;

export interface Drawn { slide: HTMLElement; missing: string[] }
/** What each video and audio element on a drawn slide plays. */
export const films = new WeakMap<Element, Film>();

const loaded = (image: HTMLImageElement) => image.getAttribute("src") ? image.decode().catch(() => undefined) : undefined;

/** A frame that nobody sees, with one slide in it at its own size and standing still. */
export async function hiddenSlide<T>(deck: Deck, index: number, files: Files, read: (drawn: Drawn) => Promise<T>): Promise<T> {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = `position: fixed; left: -${WIDTH * 2}px; top: 0; width: ${WIDTH}px; height: ${HEIGHT}px; border: 0; color-scheme: light`;
  document.body.append(frame);
  try {
    // PowerPoint does not have the app's typeface, and the words must fit in the one that it has.
    const drawn = await draw(frame, deck, index, files, true);
    ownElements(drawn.slide);
    return await read(drawn);
  } finally {
    frame.remove();
  }
}

export async function draw(frame: HTMLIFrameElement, deck: Deck, index: number, files: Files, plain = false): Promise<Drawn> {
  const page = frame.contentDocument!;
  lockFrame(page);
  const waiting: Promise<unknown>[] = [];
  const missing: string[] = [];
  const played: string[] = [];
  const picture = (path: string) => {
    const loading = files.picture(path);
    waiting.push(loading.catch(() => { missing.push(path); }));
    return loading;
  };
  // Nothing plays here, so the frame never gets the films themselves.
  const media = (path: string) => { played.push(path); return new Promise<string>(() => undefined); };
  const slide = drawSlide(page, deck, index, { picture, media, plays: false, plain }, EXPORTED);
  if (!slide) throw new Error(`Slide ${index + 1} cannot be drawn.`);
  // Those from outside the project are marked as gone already, and are not asked for.
  const nodes = [...slide.querySelectorAll<HTMLMediaElement>("video, audio")].filter((node) => !node.closest(`[${GONE}]`));
  waiting.push(...nodes.map(async (node, at) => {
    const film = await files.film(played[at]!).catch(() => { missing.push(played[at]!); return null; });
    if (!film) return (node.parentElement?.closest(`[${SOUND}]`) ?? node).setAttribute(GONE, "");
    films.set(node, film);
    if (film.poster && !node.hasAttribute("poster")) node.setAttribute("poster", film.poster);
  }));
  await Promise.all(waiting);
  await Promise.all([...slide.querySelectorAll("img")].map(loaded));
  await Promise.all([...slide.querySelectorAll<HTMLVideoElement>("video[poster]")].map(async ({ poster }) => {
    const image = new Image();
    image.src = poster;
    await image.decode().catch(() => undefined);
  }));
  await page.fonts?.ready;
  standStill(page);
  return { slide, missing };
}

function snapshot(node: Element) {
  const style = styleOf(node);
  return new Map([...style].map((name) => [name, style.getPropertyValue(name)]));
}

const DIGITS = /counters?\(\s*([\w-]+)(?:\s*,\s*("[^"]*"))?(?:\s*,\s*([\w-]+))?\s*\)|"((?:[^"\\]|\\.)*)"|(open|close)-quote/g;

/** Text that the style adds, such as a dash or a number, gets elements of its own, since only those can be measured. */
function ownElements(slide: HTMLElement) {
  const page = slide.ownerDocument;
  const view = page.defaultView!;
  const counters = new Map<string, number>();
  const count = (list: string, set: boolean) => {
    for (const [, name, value] of list.matchAll(/([\w-]+)\s+(-?\d+)/g)) counters.set(name!, set ? Number(value) : (counters.get(name!) ?? 0) + Number(value));
  };
  const written = (content: string) => {
    let text = "";
    for (const [, counter, , kind, plain, quote] of content.matchAll(DIGITS)) {
      if (counter) {
        const value = counters.get(counter) ?? 0;
        text += kind === "decimal-leading-zero" ? String(value).padStart(2, "0")
          : kind === "upper-alpha" || kind === "upper-latin" ? String.fromCharCode(64 + value) : kind === "lower-alpha" || kind === "lower-latin" ? String.fromCharCode(96 + value) : String(value);
      } else text += quote ? quote === "open" ? "“" : "”" : plain!.replace(/\\(.)/g, "$1");
    }
    return text;
  };
  const made: { parent: HTMLElement; at: "before" | "after"; node: HTMLElement }[] = [];
  const visit = (node: Element) => {
    const style = styleOf(node);
    if (style.display === "none") return;
    count(style.counterReset, true);
    count(style.counterIncrement, false);
    if (style.counterSet) count(style.counterSet, true);
    if (node.namespaceURI === "http://www.w3.org/1999/xhtml") for (const at of ["before", "after"] as const) {
      const look = view.getComputedStyle(node, `::${at}`);
      if (at === "after") [...node.children].forEach(visit);
      if (look.content === "none" || look.content === "normal" || look.display === "none") continue;
      count(look.counterReset, true);
      count(look.counterIncrement, false);
      const own = page.createElement("span");
      own.textContent = written(look.content);
      let css = "";
      for (const name of look) if (name !== "content" && !name.startsWith("counter-")) css += `${name}:${look.getPropertyValue(name)};`;
      own.style.cssText = css;
      // The rounded size could be a hair too small for the words in it.
      if (own.textContent && look.position !== "absolute" && !/^(block|flex|grid)$/.test(look.display)) own.style.width = "auto";
      made.push({ parent: node as HTMLElement, at, node: own });
    } else [...node.children].forEach(visit);
  };
  visit(slide);
  if (!made.length) return;
  // A new first or last child must not change which rules the others meet.
  const others = [...new Set(made.flatMap(({ parent }) => [...parent.querySelectorAll<HTMLElement>("*")]))];
  const before = others.map(snapshot);
  for (const { parent, at, node } of made) {
    parent.setAttribute(`data-squad-${at}`, "");
    if (at === "before") parent.prepend(node); else parent.append(node);
  }
  others.forEach((node, index) => {
    const now = snapshot(node);
    for (const [name, value] of before[index]!) if (now.get(name) !== value && !LAYOUT.test(name)) node.style.setProperty(name, value, "important");
  });
}
