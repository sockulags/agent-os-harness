import { createContext } from "react";
import type { MediaFile } from "../../contracts/MediaFile";
import type { MediaGroup } from "../../contracts/MediaGroup";

/** The pictures of the message a part stands in. The core has found them on disk and lets the app load them. */
export const PicturesContext = createContext<MediaFile[]>([]);

const FENCE = /^[ \t]*```difference[^\n]*\n([\s\S]*?)^[ \t]*```/gm;
const clean = (path: string) => path.replace(/^file:\/+(?=[A-Za-z]:)/, "").replace(/^file:\/\//, "").replaceAll("\\", "/").replace(/^\.\//, "");

/** The file a part names, by its whole path or by the end of it. */
export function pictureNamed(files: MediaFile[], name: string): MediaFile | undefined {
  const wanted = clean(name);
  return files.find(({ path }) => clean(path) === wanted) ?? files.find(({ path }) => clean(path).endsWith("/" + wanted));
}

/** What still stands under the message: a picture that a part draws is not shown twice. */
export function withoutDrawn(text: string, groups: MediaGroup[]): MediaGroup[] {
  if (!groups.length || !text.includes("```difference")) return groups;
  const files = groups.flatMap((group) => group.files);
  const drawn = new Set([...text.matchAll(FENCE)].flatMap(([, source]) => {
    try {
      const { before, after } = JSON.parse(source!) as { before?: { image?: unknown }; after?: { image?: unknown } };
      return [before?.image, after?.image].flatMap((name) => typeof name === "string" ? pictureNamed(files, name)?.path ?? [] : []);
    } catch { return []; }
  }));
  if (!drawn.size) return groups;
  return groups.flatMap((group) => {
    if (group.folder) return [group];
    const rest = group.files.filter(({ path }) => !drawn.has(path));
    return rest.length ? [{ ...group, files: rest, total: rest.length }] : [];
  });
}
