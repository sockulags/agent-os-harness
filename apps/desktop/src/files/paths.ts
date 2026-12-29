/** Text files that open for editing beside the thread. */
const TEXT = new Set(("md markdown mdx txt log ts tsx js jsx mjs cjs json jsonc json5 yaml yml toml ini cfg conf xml html htm css scss less svg "
  + "rs py java kt c h cc cpp hpp cs go rb php swift sql sh bash ps1 psm1 bat cmd vue svelte astro csv tsv graphql proto gradle tf lua r dart lock").split(" "));

const PATH = /^((?:[A-Za-z]:[\\/]|\.{0,2}[\\/])?(?:[^\s:*?"<>|\\/]+[\\/])*[^\s:*?"<>|\\/]+\.([A-Za-z]\w{0,9}))(?::(\d+))?(?:[:-]\d+)?$/;

export const slashes = (path: string) => path.replaceAll("\\", "/");

export const isText = (path: string) => TEXT.has(/\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? "");
export const isSlides = (path: string) => /\.slides\.html?$/i.test(path);
export const isMarkdown = (path: string) => /\.(md|markdown|mdx)$/i.test(path);

/** The file that inline code names, with the line it points at. */
export function namedFile(text: string): { path: string; line?: number } | null {
  const match = PATH.exec(text);
  if (!match || !TEXT.has(match[2]!.toLowerCase())) return null;
  return { path: match[1]!, line: match[3] ? Number(match[3]) : undefined };
}

/** `path` from the thread's folder, or null when it lies outside. */
export function inFolder(folder: string, path: string): string | null {
  const root = slashes(folder).replace(/\/$/, "") + "/";
  const file = slashes(path);
  if (!/^(?:[A-Za-z]:)?\//.test(file)) return file.startsWith("../") ? null : file.replace(/^\.\//, "");
  // Windows writes the same folder with different case.
  const same = /^[A-Za-z]:/.test(root) ? file.slice(0, root.length).toLowerCase() === root.toLowerCase() : file.startsWith(root);
  return same ? file.slice(root.length) : null;
}

/** An agent often names a file without its folders. Only one file may fit. */
export function findFile(files: string[], path: string): string | null {
  if (files.includes(path)) return path;
  const fits = files.filter((file) => file.toLowerCase().endsWith("/" + path.toLowerCase()) || file.toLowerCase() === path.toLowerCase());
  return fits.length === 1 ? fits[0]! : null;
}

/** The files that fit what was typed, those whose own name fits first. */
export function matchFiles(files: string[], typed: string, limit: number): string[] {
  const query = slashes(typed).toLowerCase();
  if (!query) return files.slice(0, limit);
  const ranked: [string[], string[], string[]] = [[], [], []];
  for (const file of files) {
    const path = file.toLowerCase();
    const name = path.slice(path.lastIndexOf("/") + 1);
    if (name.startsWith(query)) ranked[0].push(file);
    else if (name.includes(query)) ranked[1].push(file);
    else if (path.includes(query)) ranked[2].push(file);
  }
  return ranked.flat().slice(0, limit);
}

/** A path in a file such as a deck, from the thread's folder. */
export function beside(deck: string, path: string) {
  const parts = slashes(deck).split("/").slice(0, -1);
  for (const part of decodeURI(path).replace(/[?#].*$/, "").split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}
