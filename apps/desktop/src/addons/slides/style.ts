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

/** The same look, whatever each of the two is called. */
export const sameLook = (a: string, b: string) => { const inside = (block: string) => block.slice(block.indexOf(">")); return inside(a) === inside(b); };

export function logoChange(source: string, name: Logo, address: string) {
  const old = styleBlock(source);
  return old && { from: old.from, to: old.to, insert: withLogo(old.text, name, `url("${address}")`) };
}
export const showsLogo = (source: string) => styleBlock(source) !== null && /\sclass=["'][^"']*\blogo\b/i.test(source);

export const applied = (source: string, { from, to, insert }: { from: number; to: number; insert: string }) => source.slice(0, from) + insert + source.slice(to);

const LARGEST = 300_000;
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

/** The style that comes with Squad. It is also what the agent reads. */
export const baseStyle = async () => (await import("../../../../../crates/core/src/addons/slides/skill/styles/squad.html?raw")).default;
