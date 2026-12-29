import { bake, treatmentKey, type Treatment } from "./baked";
import type { Pack, Part } from "./pack";
import { all, kid, relation } from "./xml";

const PLAYED = new Set(["mp4", "webm", "mov", "mp3", "wav", "m4a"]);

export interface MediaFile { name: string; bytes: Uint8Array<ArrayBuffer>; film?: boolean; /** Office's own kind, which no browser shows. */ convert: boolean }

/** What did not come along, with the slides it was on. */
export class Missed {
  private found = new Map<string, Set<number>>();
  slide = 0;
  add(what: string) {
    const slides = this.found.get(what) ?? new Set();
    if (this.slide) slides.add(this.slide);
    this.found.set(what, slides);
  }
  list(): string[] {
    return [...this.found].map(([what, slides]) => {
      const numbers = [...slides].sort((a, b) => a - b);
      if (!numbers.length) return what;
      const more = numbers.length > 6 ? ` and ${numbers.length - 6} more` : "";
      return `${what} (slide${numbers.length > 1 ? "s" : ""} ${numbers.slice(0, 6).join(", ")}${more})`;
    });
  }
}

const starts = (bytes: Uint8Array, ...marks: number[]) => marks.every((mark, at) => mark < 0 || bytes[at] === mark);

/** The kind of a picture, from what it holds and not from its name. */
function kindOf(bytes: Uint8Array): { kind: string; convert: boolean } | null {
  if (starts(bytes, 0x89, 0x50, 0x4e, 0x47)) return { kind: "png", convert: false };
  if (starts(bytes, 0xff, 0xd8, 0xff)) return { kind: "jpg", convert: false };
  if (starts(bytes, 0x47, 0x49, 0x46, 0x38)) return { kind: "gif", convert: false };
  if (starts(bytes, 0x52, 0x49, 0x46, 0x46, -1, -1, -1, -1, 0x57, 0x45, 0x42, 0x50)) return { kind: "webp", convert: false };
  if (starts(bytes, 0x42, 0x4d)) return { kind: "png", convert: true };
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*<svg[\s>]/i.test(new TextDecoder().decode(bytes.subarray(0, 1000)).replace(/^\ufeff/, ""))) return { kind: "svg", convert: false };
  return null;
}

/** The pictures that the slides use, each kept once as a file beside them. */
export class Media {
  readonly files: MediaFile[] = [];
  private known = new Map<string, string | null>();
  constructor(private pack: Pack, private folder: string, private missed: Missed) {}

  /** The address of the picture that a `blip` names, or null when a browser cannot show it. */
  use(part: Part, blip: Element | null, treatment: Treatment = {}): string | null {
    const plain = !treatment.duo && !treatment.tile;
    const sharp = plain ? all(blip, "svgBlip")[0] : null;
    for (const node of [sharp, blip]) {
      const rel = node && part.rels.get(relation(node, "embed") ?? "");
      if (!rel || rel.external) continue;
      const address = this.add(rel.target, treatment);
      if (address) return address;
    }
    if (blip && (relation(blip, "link") || part.rels.get(relation(blip, "embed") ?? "")?.external)) this.missed.add("Pictures that are only linked to");
    else this.missed.add("Pictures in a format that browsers do not show, such as EMF");
    return null;
  }

  /** The address of the film or sound behind a picture, or null when a slide cannot play it. */
  play(part: Part, properties: Element): string | null {
    const file = kid(properties, "videoFile") ?? kid(properties, "audioFile");
    const rel = [part.rels.get(relation(all(properties, "media")[0] ?? null, "embed") ?? ""), part.rels.get(relation(file, "link") ?? "")].find((one) => one && !one.external);
    const ending = /\.(\w+)$/.exec(rel?.target ?? "")?.[1]?.toLowerCase().replace("m4v", "mp4") ?? "";
    if (!rel || !PLAYED.has(ending)) return null;
    const known = this.known.get(rel.target);
    if (known !== undefined) return known;
    const bytes = this.take(rel.target);
    const name = `media${this.files.length + 1}.${ending}`;
    if (bytes) this.files.push({ name, bytes, convert: false, film: true });
    const address = bytes && `${encodeURI(this.folder)}/${name}`;
    this.known.set(rel.target, address);
    return address;
  }

  private take(path: string) {
    const bytes = this.pack.media(path);
    if (!bytes) this.missed.add("Pictures, film or sound that are missing, damaged or too large");
    return bytes;
  }

  private add(path: string, treatment: Treatment) {
    const key = `${path}\n${treatmentKey(treatment)}`;
    const known = this.known.get(key);
    if (known !== undefined) return known;
    const own = this.take(path);
    const kind = own && kindOf(own);
    const baked = own && kind && (treatment.duo || treatment.tile) && !kind.convert && kind.kind !== "svg" ? bake(own, kind.kind, treatment) : null;
    let address: string | null = null;
    if (own && kind) {
      const name = `image${this.files.length + 1}.${baked ? "svg" : kind.kind}`;
      this.files.push({ name, bytes: baked ?? own, convert: kind.convert });
      address = `${encodeURI(this.folder)}/${name}`;
    }
    this.known.set(key, address);
    return address;
  }
}
