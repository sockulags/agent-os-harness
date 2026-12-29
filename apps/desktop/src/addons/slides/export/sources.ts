import type { FilesApi } from "@/files/buffer";
import { beside } from "../media";

/** A film or sound that is in the exported file itself. */
export interface Film { bytes: Uint8Array<ArrayBuffer>; ending: string; video: boolean; /** Its first picture. */ poster: string | null; milliseconds: number }
export interface FilmOn { film: Film; /** The click it starts with, or 0 for when the slide is shown. */ order: number; loud: boolean; again: boolean }
/** Reads what the deck shows, each file once. */
export interface Files { picture(path: string): Promise<string>; film(path: string): Promise<Film> }

const PATIENCE = 8000;
const TYPES: Record<string, string> = { mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4" };
export const typeOf = (ending: string) => TYPES[ending] ?? (ending === "svg" ? "image/svg+xml" : `image/${ending}`);
/** WebM plays in browsers and not in Office. */
export const playsInOffice = ({ ending }: Film) => ending !== "webm" && ending in TYPES;

export function filesOf(api: FilesApi, thread: string, deck: string): Files {
  const once = <T>(read: (path: string) => Promise<T>) => {
    const known = new Map<string, Promise<T>>();
    return (path: string) => {
      const inside = beside(deck, path);
      const loading = known.get(inside) ?? read(inside);
      known.set(inside, loading);
      return loading;
    };
  };
  return {
    picture: once((path) => api.picture(thread, path)),
    film: once(async (path) => {
      const answer = await fetch(await api.play(thread, path));
      if (!answer.ok) throw new Error(`${path} cannot be read.`);
      return readFilm(new Uint8Array(await answer.arrayBuffer()), /\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? "");
    }),
  };
}

async function readFilm(bytes: Uint8Array<ArrayBuffer>, ending: string): Promise<Film> {
  const video = typeOf(ending).startsWith("video");
  const address = URL.createObjectURL(new Blob([bytes], { type: typeOf(ending) }));
  const media = document.createElement(video ? "video" : "audio");
  const film: Film = { bytes, ending, video, poster: null, milliseconds: 0 };
  const happens = (name: string) => new Promise<boolean>((done) => {
    // A film this browser cannot play may still play in PowerPoint.
    const timer = setTimeout(() => done(false), PATIENCE);
    const end = (good: boolean) => { clearTimeout(timer); done(good); };
    media.addEventListener(name, () => end(true), { once: true });
    media.addEventListener("error", () => end(false), { once: true });
  });
  try {
    media.muted = true;
    media.preload = "auto";
    const ready = happens(video ? "loadeddata" : "loadedmetadata");
    media.src = address;
    if (!await ready) return film;
    film.milliseconds = Number.isFinite(media.duration) ? Math.round(media.duration * 1000) : 0;
    if (media instanceof HTMLVideoElement && media.videoWidth) {
      const canvas = document.createElement("canvas");
      canvas.width = media.videoWidth;
      canvas.height = media.videoHeight;
      canvas.getContext("2d")!.drawImage(media, 0, 0);
      film.poster = canvas.toDataURL("image/jpeg", 0.9);
    }
    return film;
  } finally {
    media.removeAttribute("src");
    media.load();
    URL.revokeObjectURL(address);
  }
}
