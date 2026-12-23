import { read, write } from "@/pages/localDraft";

const KEY = "harness.drawnHeights";
const KEPT = 200;

function all(): Record<string, number> {
  try {
    return JSON.parse(read(KEY) || "{}") as Record<string, number>;
  } catch {
    return {};
  }
}

/** How tall a page or diagram was last time, to keep its place in the thread until it is drawn again. */
export const drawnHeight = (id: string): number | undefined => all()[id];

export function rememberHeight(id: string, height: number) {
  const { [id]: before, ...others } = all();
  if (before === height || height <= 0) return;
  write(KEY, JSON.stringify(Object.fromEntries([...Object.entries(others).slice(1 - KEPT), [id, height]])));
}

/** A short name for a drawing's source. */
export function sourceId(source: string): string {
  let hash = 5381;
  for (let i = 0; i < source.length; i++) hash = (hash * 33 ^ source.charCodeAt(i)) >>> 0;
  return `d${hash.toString(36)}-${source.length}`;
}
