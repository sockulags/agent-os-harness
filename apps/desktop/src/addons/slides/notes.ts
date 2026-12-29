import type { DefaultTreeAdapterTypes as Tree } from "parse5";

interface Range { from: number; to: number }
/** What the speaker says, counted from the start of its slide. */
export interface Notes extends Range {
  inner: Range;
  /** Each line as it reads, with the place it has in the file. */
  lines: (Range & { text: string })[];
}

const BLOCKS = new Set(["address", "blockquote", "div", "dd", "dl", "dt", "h1", "h2", "h3", "h4", "h5", "h6", "li", "ol", "p", "pre", "ul"]);

export const isNotes = (node: Tree.ChildNode): node is Tree.Element =>
  "tagName" in node && node.tagName === "aside" && node.attrs.some(({ name }) => name === "data-notes") && Boolean(node.sourceCodeLocation);

export function readNotes(aside: Tree.Element, start: number): Notes {
  const at = aside.sourceCodeLocation!;
  const lines: Notes["lines"] = [];
  let line: Notes["lines"][number] | null = null;
  const end = () => {
    if (line) {
      line.text = line.text.replace(/[^\S\u00a0]+/g, " ").trim();
      // Space between two paragraphs is not a line of its own.
      if (line.text) lines.push(line);
    }
    line = null;
  };
  const take = ({ startOffset, endOffset }: { startOffset: number; endOffset: number }, text: string) => {
    line ??= { from: startOffset - start, to: 0, text: "" };
    line.to = endOffset - start;
    line.text += text;
  };
  const visit = (parent: Tree.Element) => {
    for (const child of parent.childNodes) {
      const place = child.sourceCodeLocation;
      if (child.nodeName === "#text" && place) take(place, (child as Tree.TextNode).value);
      if (!("tagName" in child) || child.tagName === "style" || child.tagName === "script") continue;
      if (child.tagName === "br") end();
      if (!BLOCKS.has(child.tagName)) { visit(child); continue; }
      end();
      const before = lines.length;
      visit(child);
      end();
      if (!place) continue;
      const range = { from: place.startOffset - start, to: place.endOffset - start };
      // One paragraph is one line, with its tags. An empty one is an empty line.
      if (lines.length === before + 1) lines[before] = { ...range, text: lines[before]!.text };
      else if (lines.length === before && child.tagName === "p") lines.push({ ...range, text: "" });
    }
  };
  visit(aside);
  end();
  return {
    from: at.startOffset - start, to: at.endOffset - start, lines,
    inner: { from: (at.startTag ?? at).endOffset - start, to: (at.endTag?.startOffset ?? at.endOffset) - start },
  };
}

interface Noted { source: string; notes: Notes | null }

export const notesText = ({ notes }: Pick<Noted, "notes">) => notes?.lines.map(({ text }) => text).join("\n") ?? "";
/** As the file keeps it: no space at the ends of lines and no empty lines around them. */
export const tidy = (text: string) => text.split("\n").map((line) => line.replace(/[^\S\u00a0]+/g, " ").trim()).join("\n").replace(/^\n+|\n+$/g, "");

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const cut = (source: string, { from, to }: Range, insert = "") => source.slice(0, from) + insert + source.slice(to);
/** The space at the start of the line that holds `at`. */
const indent = (source: string, at: number) => /^[ \t]*/.exec(source.slice(source.lastIndexOf("\n", at - 1) + 1))![0];

/** The slide's source with `written` as what the speaker says. Lines that did not change keep every byte. */
export function withNotes({ source, notes }: Noted, written: string): string {
  const text = tidy(written);
  if (text === notesText({ notes })) return source;
  if (!text) return notes ? cut(source, { from: source.slice(0, notes.from).trimEnd().length, to: notes.to }) : source;
  const next = text.split("\n");
  const paragraphs = (lines: string[], space: string) => lines.map((line) => `<p>${escape(line)}</p>`).join(`\n${space}`);
  if (!notes) {
    const close = source.lastIndexOf("</");
    const at = source.slice(0, close).trimEnd().length;
    const own = source.slice(0, at).includes("\n") ? indent(source, at) || "  " : "  ";
    const whole = `\n${own}<aside data-notes hidden>\n${own}  ${paragraphs(next, `${own}  `)}\n${own}</aside>`;
    return cut(source, { from: at, to: at }, source.slice(at, close).includes("\n") ? whole : `${whole}\n`);
  }
  const { lines, inner } = notes;
  // Words without a paragraph, or lines that share one, are all written anew.
  const apart = lines.every(({ from, to }) => /^<p[\s>]/i.test(source.slice(from, to)));
  if (!lines.length || !apart) {
    const own = `${indent(source, notes.from)}  `;
    return cut(source, inner, `\n${own}${paragraphs(next, own)}\n${own.slice(2)}`);
  }
  let start = 0;
  while (start < next.length && start < lines.length && next[start] === lines[start]!.text) start++;
  let end = 0;
  while (end < next.length - start && end < lines.length - start && next.at(-1 - end) === lines.at(-1 - end)!.text) end++;
  const fresh = next.slice(start, next.length - end);
  const old = lines.slice(start, lines.length - end);
  const space = indent(source, lines[0]!.from);
  if (old.length && fresh.length) return cut(source, { from: old[0]!.from, to: old.at(-1)!.to }, paragraphs(fresh, space));
  if (old.length) return cut(source, start ? { from: lines[start - 1]!.to, to: old.at(-1)!.to } : { from: old[0]!.from, to: lines[old.length]!.from });
  return start ? cut(source, { from: lines[start - 1]!.to, to: lines[start - 1]!.to }, `\n${space}${paragraphs(fresh, space)}`)
    : cut(source, { from: lines[0]!.from, to: lines[0]!.from }, `${paragraphs(fresh, space)}\n${space}`);
}

/** The deck for the audience's window, which never gets what only the speaker should see. */
export function withoutNotes({ source, slides }: { source: string; slides: readonly (Range & { notes: Notes | null })[] }) {
  return slides.reduceRight((text, { from, notes }) => notes ? cut(text, { from: from + notes.from, to: from + notes.to }) : text, source);
}
