import { strFromU8, unzipSync } from "fflate";

import { all, kid, kids, readXml, relation, text } from "./xml";

const MAX_PARTS = 20_000;
const MAX_XML = 24 * 1024 * 1024;
const MAX_ALL_XML = 160 * 1024 * 1024;
const MAX_MEDIA = 100 * 1024 * 1024;
const MAX_ALL_MEDIA = 400 * 1024 * 1024;
const DAMAGED = "This PowerPoint file cannot be read. It may be damaged or protected with a password.";

export interface Part { path: string; root: Element; rels: Map<string, Rel> }
export interface Rel { type: string; target: string; external: boolean }

export interface Theme {
  part: Part;
  colors: Record<string, Element>;
  major: string;
  minor: string;
  fills: Element[];
  lines: Element[];
  effects: Element[];
  backgrounds: Element[];
}

/** The parts of a file someone else made. Only what is asked for is unpacked, and never without end. */
export class Pack {
  private read = 0;
  private kept = 0;
  private parts = new Map<string, Part | null>();
  private themes = new Map<string, Theme>();
  readonly names = new Map<string, string>();

  constructor(private data: Uint8Array) {
    let count = 0;
    try {
      unzipSync(data, { filter: ({ name }) => {
        if (++count > MAX_PARTS) throw new Error("Too many parts.");
        this.names.set(name.toLowerCase(), name);
        return false;
      } });
    } catch {
      throw new Error(DAMAGED);
    }
  }

  /** Pictures, film and sound, which are kept until all slides are made. Null when there is no room for more. */
  media(path: string): Uint8Array<ArrayBuffer> | null {
    try {
      const bytes = this.bytes(path, Math.min(MAX_MEDIA, MAX_ALL_MEDIA - this.kept));
      this.kept += bytes?.length ?? 0;
      return bytes;
    } catch {
      return null;
    }
  }

  bytes(path: string, limit = MAX_MEDIA): Uint8Array<ArrayBuffer> | null {
    const name = this.names.get(path.toLowerCase());
    if (!name) return null;
    let done = false;
    // The size that the file states is also all the room that unpacking gets.
    const found = unzipSync(this.data, { filter: (file) => {
      if (done || file.name !== name) return false;
      if (file.originalSize > limit) throw new Error(`A part of this PowerPoint file is too large to read (${name}).`);
      return done = true;
    } });
    return found[name] as Uint8Array<ArrayBuffer> | undefined ?? null;
  }

  part(path: string): Part | null {
    const known = this.parts.get(path);
    if (known !== undefined) return known;
    const root = this.xml(path);
    const part = root && { path, root, rels: this.rels(path) };
    this.parts.set(path, part);
    return part;
  }

  private xml(path: string) {
    const bytes = this.bytes(path, MAX_XML);
    if (!bytes) return null;
    this.read += bytes.length;
    if (this.read > MAX_ALL_XML) throw new Error("This PowerPoint file is too large to read.");
    const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : null;
    return readXml(wide ? new TextDecoder(wide).decode(bytes) : strFromU8(bytes).replace(/^\ufeff/, ""));
  }

  private rels(path: string) {
    const cut = path.lastIndexOf("/") + 1;
    const found = new Map<string, Rel>();
    for (const node of kids(this.xml(`${path.slice(0, cut)}_rels/${path.slice(cut)}.rels`), "Relationship")) {
      const external = text(node, "TargetMode") === "External";
      const target = text(node, "Target") ?? "";
      const type = text(node, "Type") ?? "";
      found.set(text(node, "Id") ?? "", { type: type.slice(type.lastIndexOf("/") + 1), target: external ? target : join(path.slice(0, cut), target), external });
    }
    return found;
  }

  /** The part that `node` of `from` names in an attribute such as `r:id`. */
  named(from: Part, node: Element | null, name: string): Rel | null {
    return from.rels.get(relation(node, name) ?? "") ?? null;
  }

  /** The one part of a kind that belongs to `from`, such as the layout of a slide. */
  beside(from: Part, type: string): Part | null {
    for (const rel of from.rels.values()) if (rel.type === type && !rel.external) return this.part(rel.target);
    return null;
  }

  theme(master: Part): Theme | null {
    const part = this.beside(master, "theme");
    if (!part) return null;
    const known = this.themes.get(part.path);
    if (known) return known;
    const elements = kid(part.root, "themeElements");
    const format = kid(elements, "fmtScheme");
    const font = (name: string) => text(kid(elements, "fontScheme", name, "latin"), "typeface") || "Calibri";
    const theme: Theme = {
      part,
      colors: Object.fromEntries(kids(kid(elements, "clrScheme")).flatMap((node) => node.children[0] ? [[node.localName, node.children[0]]] : [])),
      major: font("majorFont"),
      minor: font("minorFont"),
      fills: kids(kid(format, "fillStyleLst")),
      lines: kids(kid(format, "lnStyleLst"), "ln"),
      effects: kids(kid(format, "effectStyleLst"), "effectStyle"),
      backgrounds: kids(kid(format, "bgFillStyleLst")),
    };
    this.themes.set(part.path, theme);
    return theme;
  }

  presentation(): { part: Part; slides: Part[] } {
    const root = this.xml("_rels/.rels");
    const main = kids(root, "Relationship").find((node) => /\/officeDocument$/.test(text(node, "Type") ?? ""));
    const part = this.part(join("", text(main, "Target") ?? "ppt/presentation.xml"));
    if (part?.root.localName !== "presentation") throw new Error(DAMAGED);
    const slides = kids(kid(part.root, "sldIdLst"), "sldId").flatMap((node) => {
      const rel = this.named(part, node, "id");
      const slide = rel && !rel.external ? this.part(rel.target) : null;
      return slide?.root.localName === "sld" ? [slide] : [];
    });
    return { part, slides };
  }
}

function join(folder: string, target: string) {
  const parts = target.startsWith("/") ? [] : folder.split("/").filter(Boolean);
  for (const piece of target.split("/")) {
    if (piece === "..") parts.pop();
    else if (piece && piece !== ".") parts.push(piece);
  }
  return parts.join("/");
}

/** The shapes of a slide, a layout or a master. */
export const tree = (part: Part | null) => part && kid(part.root, "cSld", "spTree");
export const placeholder = (shape: Element) => all(kids(shape).find(({ localName }) => localName.startsWith("nv")), "ph")[0] ?? null;
