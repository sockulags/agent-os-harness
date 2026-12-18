import type { ThreadItem } from "@/contracts/ThreadItem";

export type Target = {kind: "window"; id:string} | { kind: "web"; url: string } | { kind: "prototype"; id: string; title: string };
export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type Region = Point & Size;
export type Pin = { id: string; region: Region; comment: string; role?: string };
export type Selection = { version: string; size: Size; pins: Pin[] };
export type Submit = (message: string, attachments?: File[]) => Promise<boolean>;
export const sizes = {
  Phone: { width: 390, height: 844 },
  Tablet: { width: 768, height: 1024 },
  Desktop: { width: 1440, height: 900 },
};
export const control = "inline-flex shrink-0 items-center justify-center gap-1 min-h-7 rounded-md px-2 text-xs font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-primary/15 aria-pressed:text-foreground disabled:opacity-40 [&>svg]:size-4";

export function sources(items: ThreadItem[]) {
  const sources = new Map<string, { id?: string; path?: string; title: string }>();
  function visit(item: ThreadItem) {
    if (item.type === "render") sources.set("page/" + item.id, { id: item.id, title: item.title || item.id });
    if (item.type === "turn") item.items.forEach(visit);
    if (item.type === "activity") item.steps.forEach(visit);
    const files = item.type === "agent" ? item.media.flatMap(group => group.files) : item.type === "user" ? item.attachments : [];
    for (const { path } of files) {
      if (/\.html?$/i.test(path)) sources.set("file/" + path, { path, title: path.split(/[\\/]/).pop() || path });
    }
  }
  items.forEach(visit);
  return [...sources.values()].reverse();
}

export function server(input: string): Target | null {
  if (!URL.canParse(input)) return null;
  const url = new URL(input);
  if (!["http:", "https:"].includes(url.protocol) || !["localhost", "127.0.0.1"].includes(url.hostname)
    || url.username || url.password || url.search || url.hash) return null;
  return { kind: "web", url: url.href };
}

export function dimensions(size: Size) {
  return `${size.width}×${size.height}`;
}

export function label(target: Target) {
  if (target.kind === "window") return "Chosen window " + target.id;
  return target.kind === "web" ? `Launch URL: ${target.url}` : `Launch prototype: ${target.id}`;
}

export function feedback(thread: string, target: Target, selection: Selection, extras: string[]) {
  return [
    `Visual preview feedback for thread ${thread} · ${label(target)} · Current location unverified`,
    `View ${selection.version} · ${dimensions(selection.size)} ${target.kind === "window" ? "capture" : "CSS"} pixels. Regions are relative to the viewport, without verified code references.`,
    ...selection.pins.map(({ region, comment, role }, i) =>
      `${i + 1}. At ${region.x},${region.y} · ${dimensions(region)}${role ? " · reported " + role : ""} · ${comment.trim()}`),
    ...extras,
  ].join("\n");
}

// A point on a static image has no DOM target. Offer a reviewable area.
export function patch(region:Region,size:Size): Region {
  if (region.width !== 1 || region.height !== 1) return region;
  const x = Math.max(0, region.x-48), y = Math.max(0, region.y-32);
  return {x,y,width:Math.min(size.width-x,96),height:Math.min(size.height-y,64)};
}
