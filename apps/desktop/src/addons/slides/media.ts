import { tauriHost, inTauri } from "@/host";
import { slashes } from "@/files/paths";

/** Film and sound come from the address the app serves the project's files at, and from no other. */
export function mediaSource() {
  const address = new URL(inTauri() ? tauriHost.source("", "media") : "/media", location.href);
  return /^https?:$/.test(address.protocol) ? address.origin + address.pathname : address.protocol;
}

/** A path in the deck, from the thread's folder. */
export function beside(deck: string, path: string) {
  const parts = slashes(deck).split("/").slice(0, -1);
  for (const part of path.replace(/[?#].*$/, "").split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(plain(part));
  }
  return parts.join("/");
}

function plain(part: string) {
  try { return decodeURIComponent(part); } catch { return part; }
}

export const SOUND = "data-squad-sound";
const PLAYING = "data-squad-playing";
export const GONE = "data-squad-gone";

export const MEDIA = `:where([${SOUND}]) { display: inline-flex; width: 300px; height: 56px; vertical-align: bottom; }
[${SOUND}] { box-sizing: border-box; align-items: center; gap: 14px; padding: 0 20px 0 8px; border-radius: 28px; background: color-mix(in srgb, currentColor 10%, transparent); overflow: hidden; }
[${SOUND}]::before { content: ""; flex: none; width: 40px; height: 40px; border-radius: 50%; background: currentColor; -webkit-mask: ${sign("M14.5 11.5v17l14-8.5z")}; mask: ${sign("M14.5 11.5v17l14-8.5z")}; }
[${SOUND}][${PLAYING}]::before { -webkit-mask: ${sign("M13 12h5v16h-5zM22 12h5v16h-5z")}; mask: ${sign("M13 12h5v16h-5zM22 12h5v16h-5z")}; }
[${SOUND}]::after { content: attr(${SOUND}); font: 20px/1.2 system-ui, sans-serif; letter-spacing: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
[${SOUND}][${GONE}]::after { content: "Cannot play " attr(${SOUND}); }
video[${GONE}] { background: rgb(0 0 0 / .12); }
[data-squad-play] { position: absolute; width: 72px; height: 72px; margin: -36px 0 0 -36px; border-radius: 50%; pointer-events: none; background: rgb(0 0 0 / .6) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'%3E%3Cpath fill='white' d='M15 11.5v17l14-8.5z'/%3E%3C/svg%3E"); }`;

/** A disc with a hole in the form of the path. */
function sign(path: string) {
  return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'%3E%3Cpath fill-rule='evenodd' d='M0 0h40v40H0z${path}'/%3E%3C/svg%3E") center / contain`;
}

type Load = (path: string) => Promise<string>;
const loading = new WeakMap<HTMLMediaElement, Promise<void>>();
const wanted = new WeakSet<HTMLMediaElement>();

const outside = (path: string) => /^[a-z][a-z\d+.-]*:|^\/\//i.test(path);

/**
 * Readies film and sound in a copy of the deck, before it is drawn. The browser's own controls are
 * left out: a click belongs to the slides. A sound gets a sign to click on in their place.
 */
export function readyMedia(root: Element, load: Load, picture: Load, plays: boolean) {
  for (const media of root.querySelectorAll<HTMLMediaElement>("video, audio")) {
    const path = media.getAttribute("src") ?? media.querySelector("source[src]")?.getAttribute("src") ?? "";
    const seen = media.hasAttribute("controls");
    media.replaceChildren();
    for (const name of ["src", "controls", "autoplay"]) media.removeAttribute(name);
    media.setAttribute("playsinline", "");
    // Where nothing plays, a film only shows its first picture and a sound is not read at all.
    media.setAttribute("preload", plays ? "auto" : media.tagName === "VIDEO" ? "metadata" : "none");
    let mark: Element = media;
    if (media.tagName === "AUDIO" && seen) {
      mark = media.ownerDocument.createElement("span");
      for (const { name, value } of [...media.attributes]) if (name !== "preload" && name !== "playsinline") {
        mark.setAttribute(name, value);
        if (name !== "loop" && name !== "muted") media.removeAttribute(name);
      }
      mark.setAttribute(SOUND, plain(path.split("/").at(-1) ?? ""));
      media.replaceWith(mark);
      mark.append(media);
    }
    const poster = media.getAttribute("poster");
    if (poster && !/^data:/i.test(poster)) {
      media.removeAttribute("poster");
      if (!outside(poster)) picture(poster).then((address) => { media.setAttribute("poster", address); }, () => undefined);
    }
    const gone = () => { mark.setAttribute(GONE, ""); mark.removeAttribute(PLAYING); };
    if (!path || outside(path)) { gone(); continue; }
    media.addEventListener("error", gone);
    for (const name of ["play", "pause", "ended"]) media.addEventListener(name, () => mark.toggleAttribute(PLAYING, !media.paused));
    // Safari shows no picture of a film before it is asked for a moment in it.
    loading.set(media, load(path).then((address) => { media.src = plays ? address : `${address}#t=0.001`; }, gone));
  }
}

const allMedia = (slide: Element) => [...slide.querySelectorAll<HTMLMediaElement>("video, audio")];

async function start(media: HTMLMediaElement) {
  await loading.get(media);
  if (!wanted.has(media) || !media.src) return;
  try {
    await media.play();
  } catch (reason) {
    // Without a click on the page first, a browser only plays what makes no sound.
    if (!(reason instanceof DOMException && reason.name === "NotAllowedError") || media.tagName !== "VIDEO") return;
    media.muted = true;
    await media.play().catch(() => undefined);
  }
}

/** Plays what is on the slide by now, from its start, and stops what is not. */
export function playShown(slide: Element, on: boolean) {
  for (const media of allMedia(slide)) {
    const shown = on && !media.closest("[data-step]:not([data-squad-on])");
    if (shown === wanted.has(media)) continue;
    if (shown) {
      wanted.add(media);
      if (media.tagName === "VIDEO") media.muted = !media.hasAttribute("data-sound");
      void start(media);
    } else {
      wanted.delete(media);
      media.pause();
      if (on) media.currentTime = 0;
    }
  }
}

/** Stops or goes on with the film or sound at a point on the screen, and says whether one was there. */
export function toggleAt(slide: Element | null, x: number, y: number): boolean {
  const frame = slide?.ownerDocument.defaultView?.frameElement;
  if (!slide || !frame) return false;
  const { left, top, width, height } = frame.getBoundingClientRect();
  if (!width || !height) return false;
  const over = slide.ownerDocument.elementsFromPoint((x - left) / width * frame.clientWidth, (y - top) / height * frame.clientHeight);
  const found = over.find((node) => node.matches(`video, [${SOUND}]`));
  const media = found?.matches("video") ? found as HTMLMediaElement : found?.querySelector<HTMLMediaElement>("audio");
  if (!media) return false;
  if (!media.paused) media.pause();
  else {
    wanted.add(media);
    void start(media);
  }
  return true;
}

/** While editing, a film stands still with a sign on it. The sign is not part of the slide. */
export function placeSigns(slide: HTMLElement) {
  const root = slide.ownerDocument.documentElement;
  const films = [...slide.querySelectorAll("video")];
  const signs = [...root.querySelectorAll<HTMLElement>("[data-squad-play]")];
  films.forEach((film, index) => {
    let on = signs[index];
    if (!on) {
      on = slide.ownerDocument.createElement("div");
      on.setAttribute("data-squad-play", "");
      root.append(on);
    }
    const { left, top, width, height } = film.getBoundingClientRect();
    on.style.cssText = `left: ${left + width / 2}px; top: ${top + height / 2}px; scale: ${Math.min(1, width / 144, height / 100)}`;
  });
  for (const left of signs.slice(films.length)) left.remove();
}

export const isSound = (node: Element) => node.hasAttribute(SOUND);
