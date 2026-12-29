import { beside } from "./media";
import { readDeck, wholeLines } from "./deck";

/** The part of a deck that a style replaces: colours, typefaces, logo and layouts, all in one `<style data-style>`. */
interface Block { from: number; to: number; text: string; name: string }
const BLOCK = /<style\b[^>]*\bdata-style\b(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?[^>]*>[\s\S]*?<\/style\s*>/i;
const LOGOS = ["--logo", "--logo-dark"] as const;
type Logo = typeof LOGOS[number];
const logoIn = (name: Logo) => new RegExp(`(${name}\\s*:\\s*)(none|var\\([^)]*\\)|url\\(\\s*(?:"[^"]*"|'[^']*'|[^)'"]*)\\s*\\))`, "i");

export function styleBlock(source: string): Block | null {
  const found = BLOCK.exec(source);
  return found && { from: found.index, to: found.index + found[0].length, text: found[0], name: found[1] ?? found[2] ?? "" };
}

const logoOf = (block: string, name: Logo) => { const value = logoIn(name).exec(block)?.[2]; return value && /^url/i.test(value) ? value : null; };
const withLogo = (block: string, name: Logo, logo: string) => logoIn(name).test(block)
  ? block.replace(logoIn(name), (_all, start: string) => start + logo) : block.replace(/<\/style\s*>$/i, (end) => `  :root { ${name}: ${logo}; }\n${end}`);

/** The one change that gives a deck another style, or null when either does not have its look in one place. */
export function styleChange(source: string, style: string) {
  const [old, next] = [styleBlock(source), styleBlock(style)];
  if (!old || !next) return null;
  // A style without a logo leaves the one that is there.
  const own = LOGOS.some((name) => logoOf(next.text, name));
  const insert = LOGOS.reduce((block, name) => {
    const logo = own ? null : logoOf(old.text, name);
    return logo ? withLogo(block, name, logo) : block;
  }, next.text);
  return { from: old.from, to: old.to, insert };
}

export function logoChange(source: string, name: Logo, address: string) {
  const old = styleBlock(source);
  return old && { from: old.from, to: old.to, insert: withLogo(old.text, name, `url("${address}")`) };
}
export const showsLogo = (source: string) => styleBlock(source) !== null && /\sclass=["'][^"']*\blogo\b/i.test(source);

export const applied = (source: string, { from, to, insert }: { from: number; to: number; insert: string }) => source.slice(0, from) + insert + source.slice(to);

const LONGEST = 12;
const LARGEST = 300_000;

/**
 * The deck as a style: each layout once. In the project its pictures are found from the project's
 * folder. A style for all projects stands alone, so its pictures come with it when they are small.
 */
export async function asStyle(source: string, path: string, everywhere: boolean, picture: (path: string) => Promise<string>): Promise<string> {
  const seen = new Set<string>();
  const gone = readDeck(source).slides.filter((slide) => {
    const layout = /^<section\b[^>]*?\sclass=["']?([^"'>]+)/i.exec(slide.source)?.[1]?.trim();
    const more = layout ? seen.has(layout) : seen.size >= LONGEST;
    seen.add(layout ?? `${slide.from}`);
    return more;
  });
  let text = source;
  for (const slide of gone.reverse()) {
    const { from, to } = wholeLines(text, slide);
    text = text.slice(0, from) + text.slice(to);
  }
  const images = [...text.matchAll(/(<img\b[^>]*?\ssrc\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi)].filter((found) => !/^(?:[a-z][a-z\d+.-]*:|\/\/|$)/i.test(found[2] ?? found[3] ?? ""));
  for (const found of images.reverse()) {
    const old = found[2] ?? found[3]!;
    let next = encodeURI(beside(path, old)).replace(/[#?]/g, encodeURIComponent);
    if (everywhere) {
      const data = await picture(old).catch(() => "");
      next = data.length <= LARGEST ? data : "";
    }
    const at = found.index + found[1]!.length;
    text = `${text.slice(0, at)}"${next}"${text.slice(found.index + found[0].length)}`;
  }
  return text;
}

const WIDE = 480;
const read = (file: Blob) => new Promise<string>((done, failed) => {
  const reader = new FileReader();
  reader.onload = () => done(String(reader.result));
  reader.onerror = () => failed(new Error("The picture could not be read."));
  reader.readAsDataURL(file);
});

/** A logo small enough to live in the style itself. */
export async function logoAddress(file: File): Promise<string> {
  const address = await read(file);
  const image = new Image();
  image.src = address;
  await image.decode().catch(() => { throw new Error("This picture cannot be used as a logo. Choose an SVG or a PNG file."); });
  if (file.type === "image/svg+xml" && address.length <= LARGEST) return address;
  const scale = Math.min(1, WIDE / (image.naturalWidth || WIDE));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round((image.naturalWidth || WIDE) * scale));
  canvas.height = Math.max(1, Math.round((image.naturalHeight || WIDE / 3) * scale));
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

const FILES: Record<string, () => Promise<{ default: string }>> = {
  signal: () => import("../../../../crates/core/src/skills/slides/styles/signal.html?raw"),
  harbor: () => import("../../../../crates/core/src/skills/slides/styles/harbor.html?raw"),
  almanac: () => import("../../../../crates/core/src/skills/slides/styles/almanac.html?raw"),
};
/** The styles that come with Squad. They are also what the agent reads. */
export const startingStyles = () => Promise.all(Object.entries(FILES).map(async ([id, load]) => ({ id, source: (await load()).default })));
