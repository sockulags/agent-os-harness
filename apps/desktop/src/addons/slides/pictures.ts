/** Files the user puts on a slide: what they are, how large, and what is written for them. */

import type { Box } from "./geometry";

export const ACCEPTED = "image/*,video/mp4,video/webm,video/quicktime,audio/*,.mp4,.webm,.mov,.mp3,.wav,.m4a";
/** Enough for a slide that fills a large screen. */
const LARGEST = 2560;
const MAX_PICTURE = 10 * 1024 * 1024;
const MAX_MEDIA = 100 * 1024 * 1024;
const PATIENCE = 8000;

export type Kind = "picture" | "video" | "sound";
export interface Ready { kind: Kind; name: string; data: Blob; width: number; height: number }

const TYPES: Record<string, [Kind, string]> = {
  png: ["picture", "image/png"], jpg: ["picture", "image/jpeg"], jpeg: ["picture", "image/jpeg"], gif: ["picture", "image/gif"], webp: ["picture", "image/webp"],
  avif: ["picture", "image/avif"], svg: ["picture", "image/svg+xml"], mp4: ["video", "video/mp4"], webm: ["video", "video/webm"], mov: ["video", "video/quicktime"],
  mp3: ["sound", "audio/mpeg"], wav: ["sound", "audio/wav"], m4a: ["sound", "audio/mp4"],
};
const SAME: Record<string, string> = { "audio/mp3": "mp3", "audio/x-m4a": "m4a", "audio/aac": "m4a", "audio/x-wav": "wav", "audio/wave": "wav" };

/** The ending to save it with, or null when a slide has no use for it. */
function ending({ name, type }: File): string | null {
  const own = /\.(\w+)$/.exec(name)?.[1]?.toLowerCase();
  if (own && TYPES[own]) return own === "jpeg" ? "jpg" : own;
  return SAME[type] ?? Object.entries(TYPES).find(([, [, known]]) => known === type)?.[0] ?? (type.startsWith("image/") || own === "heic" || own === "heif" ? "jpg" : null);
}

export function fileName(name: string, ending: string) {
  const stem = name.replace(/\.\w+$/, "").normalize("NFC").replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return `${stem && stem !== "image" ? stem : "picture"}.${ending}`;
}

/** The folder for what is on the slides, beside them: `docs/launch-media`. */
export const mediaFolder = (deck: string) => deck.replace(/(\.slides)?\.html?$/i, "") + "-media";

/** How the deck names a file that lies in its media folder. Letters of any language stay readable. */
export const addressOf = (deck: string, path: string) => path.slice(deck.lastIndexOf("/") + 1).replace(/[%\s"#?<>&]/g, encodeURIComponent);

const megabytes = (bytes: number) => Math.round(bytes / 1024 / 1024);

async function picture(address: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = address;
  await image.decode();
  return image;
}

const encoded = (canvas: HTMLCanvasElement, type: string) => new Promise<Blob>((done, fail) => canvas.toBlob((data) => data ? done(data) : fail(new Error("The picture could not be made smaller.")), type, 0.88));

function seeThrough(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ink = canvas.getContext("2d", { willReadFrequently: true })!;
  ink.drawImage(image, 0, 0, 128, 128);
  const { data } = ink.getImageData(0, 0, 128, 128);
  for (let at = 3; at < data.length; at += 4) if (data[at]! < 250) return true;
  return false;
}

async function readyPicture(file: File, end: string): Promise<Ready> {
  const address = URL.createObjectURL(file.type || !TYPES[end] ? file : new Blob([file], { type: TYPES[end][1] }));
  try {
    const image = await picture(address).catch(() => { throw new Error(`${file.name || "This picture"} cannot be read. Save it as PNG or JPEG and try again.`); });
    // A drawing may say no size of its own.
    const width = image.naturalWidth || 480;
    const height = image.naturalHeight || 360;
    const name = fileName(file.name, end);
    const scale = Math.min(1, LARGEST / Math.max(width, height));
    const known = TYPES[/\.(\w+)$/.exec(file.name)?.[1]?.toLowerCase() ?? ""] ?? Object.values(TYPES).find(([, type]) => type === file.type);
    const asIs = end === "svg" || end === "gif" || (scale === 1 && known && file.size <= MAX_PICTURE);
    if (asIs) {
      if (file.size > MAX_PICTURE) throw new Error(`${file.name} is larger than ${megabytes(MAX_PICTURE)} MB.`);
      return { kind: "picture", name, data: file, width, height };
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ink = canvas.getContext("2d")!;
    ink.imageSmoothingQuality = "high";
    ink.drawImage(image, 0, 0, canvas.width, canvas.height);
    const clear = end !== "jpg" && seeThrough(image);
    let data = await encoded(canvas, end === "png" || clear ? "image/png" : "image/jpeg");
    if (!clear && data.size > MAX_PICTURE) data = await encoded(canvas, "image/jpeg");
    if (data.size > MAX_PICTURE) throw new Error(`${file.name || "This picture"} is larger than ${megabytes(MAX_PICTURE)} MB.`);
    return { kind: "picture", name: fileName(file.name, data.type === "image/png" ? "png" : "jpg"), data, width: canvas.width, height: canvas.height };
  } finally {
    URL.revokeObjectURL(address);
  }
}

async function readyFilm(file: File, end: string): Promise<Ready> {
  const address = URL.createObjectURL(file);
  const film = document.createElement("video");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((done, fail) => {
      film.onloadedmetadata = () => done();
      film.onerror = () => fail(new Error(`${file.name} cannot be played here. Save it as an MP4 with H.264 and try again.`));
      // A phone that saves power may not read a film before it is played.
      timer = setTimeout(done, PATIENCE);
      film.muted = true;
      film.preload = "metadata";
      film.src = address;
    });
    return { kind: "video", name: fileName(file.name, end), data: file, width: film.videoWidth || 1280, height: film.videoHeight || 720 };
  } finally {
    clearTimeout(timer);
    film.removeAttribute("src");
    film.load();
    URL.revokeObjectURL(address);
  }
}

export async function ready(file: File): Promise<Ready> {
  const end = ending(file);
  if (!end) throw new Error(`${file.name || "This file"} is not a picture, video or sound that slides can show.`);
  const [kind] = TYPES[end]!;
  if (file.size > MAX_MEDIA) throw new Error(`${file.name} is larger than ${megabytes(MAX_MEDIA)} MB.`);
  if (kind === "picture") return readyPicture(file, end);
  if (kind === "video") return readyFilm(file, end);
  return { kind, name: fileName(file.name, end), data: file, width: 360, height: 56 };
}

/** What stands in the file for it. The controls are for other browsers; the app has its own. */
export function markup(kind: Kind, address: string, { x, y, width, height }: Box) {
  const style = `style="position: absolute; left: ${x}px; top: ${y}px; width: ${width}px; height: ${height}px"`;
  if (kind === "picture") return `<img src="${address}" alt="" ${style}>`;
  return kind === "video" ? `<video src="${address}" controls ${style}></video>` : `<audio src="${address}" controls ${style}></audio>`;
}

/** A photo fills the place it takes over. A drawing or logo must not lose its edges. */
export const fitting = (name: string) => /\.(png|svg|gif)$/i.test(name) ? "contain" : "cover";
