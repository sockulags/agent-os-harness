import { slashes } from "@/files/paths";

/** A path in the deck, from the thread's folder. */
export function beside(deck: string, path: string) {
  const parts = slashes(deck).split("/").slice(0, -1);
  let plain = path;
  // A name may hold a lone percent sign.
  try { plain = decodeURI(path); } catch { /* It stands for itself. */ }
  for (const part of plain.replace(/[?#].*$/, "").split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

/** Reads each picture of a deck once. */
export function picturesOf(deck: string, load: (path: string) => Promise<string>) {
  const known = new Map<string, Promise<string>>();
  return (path: string) => {
    const inside = beside(deck, path);
    const loading = known.get(inside) ?? load(inside);
    known.set(inside, loading);
    return loading;
  };
}
