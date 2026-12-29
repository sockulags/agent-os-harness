/** What a Markdown message says once it is drawn, without parsing it in full: a long thread has thousands. */
const FENCE = /^\s*(`{3,}|~{3,})\s*([^\s`]*)\s*([^`]*)$/;
const RULE = /^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,}|=+\s*)$/;
const QUOTE = /^ {0,3}> ?/;
const LIST = /^\s*(?:[-*+]|\d{1,9}[.)])(?:\s+(?:\[[ xX]\]\s+)?|$)/;
const HEADING = /^ {0,3}#{1,6}(?:\s+|$)/;
const COLUMNS = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const DEFINITION = /^ {0,3}\[([^\]^][^\]]*)\]:\s*\S+/;
const DRAWN = new Set(["mermaid", "svg", "diagram", "difference", "steps", "choice"]);

const VERBATIM = /\\([!-/:-@[-`{-~])|(?<!`)(`+)(?!`)([\s\S]*?[^`])\2(?!`)|<((?:https?:|mailto:)[^\s<>]*|[\w.+-]+@[\w.-]+)>/g;
const DESTINATION = String.raw`\((?:<[^<>]*>|[^()\s]*(?:\([^()]*\)[^()\s]*)*)(?:\s+(?:"[^"]*"|'[^']*'))?\)`;
const LINK = new RegExp(String.raw`!?\[([^[\]]*)\]` + DESTINATION, "g");
const REFERENCE = /!?\[([^[\]]+)\]\[([^[\]]*)\]/g;
const SHORTCUT = /!?\[([^[\]]+)\]()/g;
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", hellip: "…", mdash: "—", ndash: "–", copy: "©", rarr: "→", larr: "←" };
const PATH = /^(?:[A-Za-z]:\\|\/)(?:[^\\/\n]+[\\/]){2,}([^\\/\n]+\.\w+)$/;

/** Inline code as it is shown: a whole path by its file name. */
export const inlineCode = (text: string) => PATH.exec(text)?.[1] ?? text;

function entity(all: string, name: string) {
  if (!name.startsWith("#")) return ENTITIES[name] ?? all;
  const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
}

function inline(source: string, defined: ReadonlySet<string>) {
  if (!/[\\`*_~[<&]/.test(source)) return source;
  // What stands for itself is set aside, so that no rule below reads it.
  const kept: string[] = [];
  const reference = (all: string, words: string, name: string) => defined.has((name || words).toLowerCase()) ? words : all;
  const text = source.replace(VERBATIM, (_, escaped?: string, ticks?: string, code?: string, link?: string) => {
    const words = code?.replaceAll("\n", " ");
    kept.push(escaped ?? link ?? inlineCode(words && /^ .*\S.* $/.test(words) ? words.slice(1, -1) : words ?? ticks ?? ""));
    return `\ue000${kept.length - 1}\ue001`;
  });
  return text
    .replace(LINK, "$1").replace(LINK, "$1")
    .replace(REFERENCE, reference).replace(REFERENCE, reference).replace(SHORTCUT, reference)
    .replace(/(\*{2,3})(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/\*(?=[^\s*])([^*]*?[^\s*])\*/g, "$1")
    .replace(/(?<![\p{L}\p{N}_])(_{1,3})(?=[^\s_])([\s\S]*?[^\s_])\1(?![\p{L}\p{N}_])/gu, "$2")
    .replace(/(?<!~)(~{1,2})(?=[^\s~])([^~]*?[^\s~([{])\1(?!~)/g, "$2")
    .replace(/&(#\d+|#[xX][\da-fA-F]+|\w+);/g, entity)
    .replace(/\\\n/g, "\n")
    .replace(/\ue000(\d+)\ue001/g, (all, at: string) => kept[Number(at)] ?? all);
}

const cells = (line: string) => line.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).map((cell) => cell.trim()).join("\n");

/** The words of `source`, and whether it has a block of code. A drawing counts with its source, which holds the words in it. */
export function markdownText(source: string): { text: string; code: boolean } {
  const lines = source.split("\n");
  const defined = new Set(source.includes("]:") ? lines.flatMap((line) => DEFINITION.exec(line)?.[1]?.toLowerCase() ?? []) : []);
  const out: string[] = [];
  let code = false;
  let prose: string[] = [];
  let fence: { mark: string; indent: number; quoted: boolean } | null = null;
  let list = false, table = false, indented = false, blank = true;
  const flush = () => {
    if (prose.length) out.push(inline(prose.join("\n"), defined));
    prose = [];
    table = false;
  };
  for (const raw of lines) {
    let line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (fence) {
      if (fence.quoted) line = line.replace(QUOTE, "");
      const closing = line.replace(/^[\s>]*/, "").trimEnd();
      if (closing.length >= fence.mark.length && closing === fence.mark[0]!.repeat(closing.length)) fence = null;
      else out.push(line.slice(Math.min(fence.indent, line.length - line.trimStart().length)));
      continue;
    }
    if (!line.trim()) {
      flush();
      blank = true;
      continue;
    }
    if (!list && (blank || indented) && !prose.length && /^(?: {4}|\t)/.test(line)) {
      code = indented = true;
      blank = false;
      out.push(line.replace(/^(?: {4}|\t)/, ""));
      continue;
    }
    indented = false;
    if (blank && !/^\s/.test(line)) list = false;
    blank = false;
    if (RULE.test(line) && (!/^\s*=/.test(line) || prose.length)) {
      flush();
      continue;
    }
    for (;;) {
      const mark = QUOTE.exec(line) ?? LIST.exec(line);
      // A number at the start of a wrapped line is no list, unless one begins or goes on there.
      if (!mark || (!list && prose.length && /^\s*(?!1[.)])\d/.test(mark[0]))) break;
      if (!mark[0].includes(">")) { flush(); list = true; }
      line = line.slice(mark[0].length);
    }
    const opened = FENCE.exec(line);
    if (opened) {
      flush();
      fence = { mark: opened[1]!, indent: raw.length - raw.trimStart().length, quoted: QUOTE.test(raw) };
      if (!DRAWN.has(opened[2]!)) code = true;
      out.push(`${opened[3]!.trim()}\n${opened[2]!}`);
      continue;
    }
    if (DEFINITION.test(line)) continue;
    if (HEADING.test(line)) {
      flush();
      prose.push(line.replace(HEADING, "").replace(/\s+#+\s*$/, ""));
      flush();
      continue;
    }
    if (!table && line.includes("-") && prose.at(-1)?.includes("|") && COLUMNS.test(line)) {
      prose.push(cells(prose.pop()!));
      table = true;
      continue;
    }
    prose.push(table ? cells(line) : line.trim());
  }
  flush();
  const text = out.join("\n");
  return { text: /<details\b/i.test(source) ? text.replace(/<\/?(?:details|summary)(?:\s+open)?\s*>/gi, "") : text, code };
}
