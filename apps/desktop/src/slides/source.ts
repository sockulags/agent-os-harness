import { wholeLines, type Place, type Slide } from "./deck";

/** Small changes to a slide's source. Everything they do not name keeps every byte. */

interface Attribute { name: string; from: number; to: number; value: { from: number; to: number; quoted: boolean } | null }

function attributes(source: string, place: Place): { list: Attribute[]; end: number } {
  const tag = source.slice(place.from, place.inner[0]);
  const name = /^<[^\s/>]+/.exec(tag)![0].length;
  const find = /[\s/]+([^\s/>=][^\s/>=]*)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/gy;
  find.lastIndex = name;
  const list: Attribute[] = [];
  let end = name;
  for (let match = find.exec(tag); match; match = find.exec(tag)) {
    const from = place.from + match.index;
    const text = match[2];
    const quoted = text !== undefined && /^["']/.test(text);
    const to = from + match[0].length;
    const close = to - Number(quoted);
    list.push({ name: match[1]!.toLowerCase(), from, to, value: text === undefined ? null : { from: to - text.length + Number(quoted), to: close, quoted } });
    end = find.lastIndex;
  }
  return { list, end: place.from + end };
}

const splice = (source: string, from: number, to: number, text: string) => source.slice(0, from) + text + source.slice(to);
const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

/** Sets one attribute, or takes it away. An empty one is only its name. */
export function withAttribute(source: string, place: Place, name: string, value: string | null): string {
  const { list, end } = attributes(source, place);
  const found = list.find((one) => one.name === name);
  const whole = value === "" && name !== "alt" ? ` ${name}` : ` ${name}="${escape(value ?? "")}"`;
  if (!found) return value === null ? source : splice(source, end, end, whole);
  if (value === null) return splice(source, found.from, found.to, "");
  if (found.value?.quoted && source[found.value.to] === '"') return splice(source, found.value.from, found.value.to, escape(value));
  return splice(source, found.from, found.to, whole);
}

interface Declaration { name: string; from: number; to: number; value: [number, number] }

/** Where each declaration of a style stands. Quotes may be written as `&quot;` in it. */
function declarations(style: string): Declaration[] {
  const found: Declaration[] = [];
  let start = 0;
  let quote = "";
  let depth = 0;
  const close = (end: number) => {
    const text = style.slice(start, end);
    const match = /^(\s*)([\w-]+)(\s*:\s*)([\s\S]*?)(\s*!\s*important)?\s*$/i.exec(text);
    if (match) {
      const at = start + match[1]!.length;
      const value = at + match[2]!.length + match[3]!.length;
      found.push({ name: match[2]!.toLowerCase(), from: at, to: end, value: [value, value + match[4]!.length] });
    }
    start = end + 1;
  };
  for (let at = 0; at < style.length; at++) {
    let sign = style[at]!;
    if (sign === "&") {
      const entity = /^&(quot|#34|apos|#39|\w+|#\w+);/i.exec(style.slice(at, at + 12));
      if (!entity) continue;
      at += entity[0].length - 1;
      sign = /quot|#34/i.test(entity[1]!) ? '"' : /apos|#39/i.test(entity[1]!) ? "'" : "";
    }
    if (quote) { if (sign === quote) quote = ""; }
    else if (sign === '"' || sign === "'") quote = sign;
    else if (sign === "(") depth++;
    else if (sign === ")") depth = Math.max(0, depth - 1);
    else if (sign === ";" && !depth) close(at);
  }
  close(style.length);
  return found;
}

export type Styles = Record<string, string | null>;

function restyled(style: string, changes: Styles) {
  let result = style;
  for (const [name, value] of Object.entries(changes)) {
    const same = declarations(result).filter((one) => one.name === name);
    const last = same.at(-1);
    if (value === null) {
      for (const { from, to } of same.reverse()) {
        const end = result[to] === ";" ? to + 1 : to;
        const rest = result.slice(end).trimStart();
        result = rest ? result.slice(0, from) + rest : result.slice(0, from).trimEnd();
      }
    } else if (last) result = splice(result, ...last.value, value);
    else {
      const before = result.trimEnd();
      const closed = !before || before.endsWith(";");
      result = `${before}${closed ? before && " " : "; "}${name}: ${value}${before && closed ? ";" : ""}`;
    }
  }
  return result;
}

/** Changes or adds only these declarations in the element's own style. Null takes one away. */
export function withStyle(source: string, place: Place, changes: Styles): string {
  const { list, end } = attributes(source, place);
  const found = list.find(({ name }) => name === "style");
  const before = found?.value ? source.slice(found.value.from, found.value.to) : "";
  const after = restyled(before, changes);
  if (after === before) return source;
  if (!after) return splice(source, found!.from, found!.to, "");
  if (found?.value?.quoted) return splice(source, found.value.from, found.value.to, after);
  return found ? splice(source, found.from, found.to, ` style="${after}"`) : splice(source, end, end, ` style="${after}"`);
}

const indent = (source: string, at: number) => /^[^\S\n]*/.exec(source.slice(source.lastIndexOf("\n", at - 1) + 1))![0];

/** Puts an element last on the slide, on a line of its own where the others have one. */
export function appended(slide: Slide, html: string): string {
  const { source, places } = slide;
  const [start, end] = places[0]!.inner;
  const inside = source.slice(start, end);
  const at = start + inside.trimEnd().length;
  if (!inside.includes("\n")) return splice(source, end, end, html);
  // Beside the opening tag there is no line to follow, so it goes one step in from the closing one.
  const alone = source.lastIndexOf("\n", at - 1) < 0;
  return splice(source, at, at, `\n${alone ? `${indent(source, end)}  ` : indent(source, at)}${html}`);
}

/** Without the element, and without its lines when nothing else stands on them. */
export function without({ source }: Slide, place: Place): string {
  const { from, to } = wholeLines(source, place);
  return splice(source, from, to, "");
}

/** The element twice, and the number the new one has. */
export function doubled(slide: Slide, index: number): { source: string; place: number } {
  const place = slide.places[index]!;
  const { source } = slide;
  const own = source.slice(place.from, place.to);
  const line = source.lastIndexOf("\n", place.from - 1) + 1;
  const alone = line > 0 && !source.slice(line, place.from).trim() && /^\s*(\n|$)/.test(source.slice(place.to));
  return {
    source: splice(source, place.to, place.to, alone ? `\n${source.slice(line, place.from)}${own}` : own),
    place: index + slide.places.filter(({ from, to }) => from >= place.from && to <= place.to).length,
  };
}

/** The slide's elements by kind. While it is the same, a number still means the same element. */
export function shape({ source, places }: Slide): string {
  const name = /<([^\s/>]+)/y;
  return places.map(({ from }) => { name.lastIndex = from; return name.exec(source)?.[1]; }).join();
}
