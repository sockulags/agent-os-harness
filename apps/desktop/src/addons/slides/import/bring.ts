import type { FilesApi } from "@/files/buffer";
import { findFile, slashes } from "@/files/paths";
import { convert } from "./convert";
import type { MediaFile } from "./media";

/** As large as a picture that a slide can show. */
const MAX_PICTURE = 10 * 1024 * 1024;
const WIDEST = 2560;

const parts = (path: string) => {
  const plain = slashes(path);
  const cut = plain.lastIndexOf("/") + 1;
  return { folder: plain.slice(0, cut), name: plain.slice(cut).replace(/\.pptx$/i, "") };
};
/** The slides that belong to a PowerPoint file. `count` names another copy of them. */
export function slidesBeside(path: string, count = 1) {
  const { folder, name } = parts(path);
  return `${folder}${name}${count > 1 ? `-${count}` : ""}.slides.html`;
}

/** The PowerPoint file itself, and the slides that were made from it before. */
export async function look(thread: string, path: string, api: FilesApi): Promise<{ path: string; slides: string | null }> {
  const files = await api.list(thread);
  const inside = findFile(files, path) ?? path;
  const slides = slidesBeside(inside);
  return { path: inside, slides: await taken(thread, slides, api, files) ? slides : null };
}
/** Git may leave a file out of the list that is there all the same. */
const taken = async (thread: string, path: string, api: FilesApi, files: string[]) =>
  files.some((one) => one.toLowerCase() === path.toLowerCase()) || api.read(thread, path).then(() => true, () => false);

/** Draws a picture again when a browser cannot show it as it is, or when it is too large for a slide. */
async function fitting({ bytes, convert, name, film }: MediaFile): Promise<Uint8Array<ArrayBuffer>> {
  if (film || !convert && bytes.length <= MAX_PICTURE) return bytes;
  const image = await createImageBitmap(new Blob([bytes]));
  const scale = Math.min(1, WIDEST / image.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const made = await new Promise<Blob | null>((done) => canvas.toBlob(done, name.endsWith("jpg") ? "image/jpeg" : "image/png", 0.9));
  if (!made || made.size > MAX_PICTURE) throw new Error("The picture is too large.");
  return new Uint8Array(await made.arrayBuffer());
}

/** Makes slides from a PowerPoint file and puts them beside it, with their pictures. */
export async function bring(thread: string, path: string, api: FilesApi, tell: (what: string) => void): Promise<{ path: string; missed: string[] }> {
  const data = Uint8Array.from(atob(await api.addons.slides.presentation(thread, path)), (one) => one.charCodeAt(0));
  const files = await api.list(thread);
  let count = 1;
  while (await taken(thread, slidesBeside(path, count), api, files)) count++;
  const target = slidesBeside(path, count);
  const { folder } = parts(path);
  // These marks would cut the address of a picture short.
  const media = `${parts(target).name.replace(/\.slides\.html$/, "").replace(/[#?:\\]/g, "-")}-media`;
  const made = await convert(data, { title: parts(path).name, folder: media }, (slide, of) => tell(`Slide ${slide} of ${of}`));
  let { html } = made;
  const { missed } = made;
  let lost = 0;
  for (const [at, file] of made.media.entries()) {
    tell(`${file.film ? "Film or sound" : "Picture"} ${at + 1} of ${made.media.length}`);
    const wanted = `${media}/${file.name}`;
    const bytes = await fitting(file).catch(() => null);
    if (!bytes) { lost++; continue; }
    const got = slashes(await api.put(thread, folder + wanted, new Blob([bytes]))).slice(folder.length);
    if (got !== wanted) for (const name of ["src", "poster"]) html = html.replaceAll(`${name}="${encodeURI(wanted)}"`, `${name}="${encodeURI(got)}"`);
  }
  if (lost) missed.push(lost === 1 ? "One picture that is too large or in an old format" : `${lost} pictures that are too large or in an old format`);
  return { path: await api.addons.slides.create(thread, target, html), missed };
}
