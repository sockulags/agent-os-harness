export type Css = Record<string, string>;
export interface Node { tag: string; cls: string[]; style: Css; attrs: Record<string, string>; kids: (Node | string)[] }

export function node(tag: string, given: Partial<Omit<Node, "tag">> = {}): Node {
  return { tag, cls: [], style: {}, attrs: {}, kids: [], ...given };
}

const VOID = new Set(["br", "img", "col"]);
/** What stands inside a line of text and never on a line of its own. */
const INLINE = new Set(["span", "strong", "em", "u", "s", "sup", "sub", "a", "br", "title"]);
const MARKS: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "\u00a0": "&nbsp;" };

/** Characters that no HTML file may hold are left out. */
export const escape = (text: string) => text.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f\ufffe\uffff]/g, "").replace(/[&<>"\u00a0]/g, (mark) => MARKS[mark]!);

export const declare = (style: Css) => Object.entries(style).map(([name, value]) => `${name}: ${value}`).join("; ");

/** One element on each line. Text stays on the line of the element that holds it. */
export function write(item: Node | string, depth = 0): string {
  if (typeof item === "string") return escape(item);
  const { tag, cls, style, attrs, kids } = item;
  let open = `<${tag}`;
  if (cls.length) open += ` class="${escape(cls.join(" "))}"`;
  for (const [name, value] of Object.entries(attrs)) open += value === "" && name !== "alt" ? ` ${name}` : ` ${name}="${escape(value)}"`;
  if (Object.keys(style).length) open += ` style="${escape(declare(style))}"`;
  open += ">";
  if (VOID.has(tag)) return open;
  const line = kids.every((one) => typeof one === "string" || INLINE.has(one.tag));
  if (line) return `${open}${kids.map((one) => write(one)).join("")}</${tag}>`;
  const pad = "  ".repeat(depth + 1);
  return `${open}\n${kids.map((one) => pad + write(one, depth + 1)).join("\n")}\n${"  ".repeat(depth)}</${tag}>`;
}

/** A number without a long tail. */
export const short = (value: number, digits = 1) => {
  const rounded = Number((Number.isFinite(value) ? value : 0).toFixed(digits));
  return String(rounded === 0 ? 0 : rounded);
};
export const px = (value: number) => { const text = short(value); return text === "0" ? "0" : `${text}px`; };

/** A name from the file, as the name of a class. */
export const slug = (name: string, other: string) =>
  name.normalize("NFKD").toLowerCase().replace(/[^a-z\d]+/g, "-").replace(/^[-\d]+|-+$/g, "").slice(0, 40).replace(/-$/, "") || other;

/** Text for `content` in CSS. */
export const quoted = (text: string) => `"${text.replace(/["\\<>&\n\r\f\0]/g, (mark) => `\\${mark.charCodeAt(0).toString(16)} `)}"`;
