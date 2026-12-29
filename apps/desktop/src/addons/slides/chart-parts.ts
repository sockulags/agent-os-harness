/** How wide a text is, in pixels. */
export type Measure = (text: string, size: number, bold?: boolean) => number;

/** Without a browser: about as wide as Arial, and rather a little wider than too narrow. */
export const guess: Measure = (text, size, bold = false) => {
  let em = 0;
  for (const letter of text) em += /[iljtfrI.,:;'|()\s!-]/.test(letter) ? 0.33 : /[mwMW@%—]/.test(letter) ? 0.88 : /[A-ZÅÄÖÆØ&]/.test(letter) ? 0.69 : 0.56;
  return em * size * (bold ? 1.07 : 1);
};

export function measureIn(family: string): Measure {
  const pen = document.createElement("canvas").getContext("2d");
  if (!pen) return guess;
  return (text, size, bold = false) => {
    pen.font = `${bold ? 600 : 400} ${size}px ${family}`;
    return pen.measureText(text).width;
  };
}

export const escapeText = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
export const round = (value: number) => String(Math.round(value * 10) / 10);

/** So many series have colours of their own. */
export const HUES = 5;

export const text = (x: number, y: number, words: string, look = "", anchor: "start" | "middle" | "end" = "start", size = 20, more = "") =>
  `<text x="${round(x)}" y="${round(y + size * 0.35)}" font-size="${size}"${look && ` class="${look}"`}${anchor === "start" ? "" : ` text-anchor="${anchor}"`}${more}>${escapeText(words)}</text>`;

/** Cuts a text that has no room, at its end. */
export function cut(text: string, size: number, room: number, measure: Measure) {
  if (measure(text, size) <= room) return text;
  let end = text.length;
  while (end > 1 && measure(`${text.slice(0, end).trimEnd()}…`, size) > room) end--;
  return `${text.slice(0, end).trimEnd()}…`;
}

export function wrap(text: string, size: number, room: number, most: number, measure: Measure): string[] {
  const lines: string[] = [];
  let line = "";
  const parts = text.split(" ").flatMap((word) => measure(word, size) > room && word.includes("-") ? word.split(/(?<=-)/) : [word]);
  parts.forEach((word, at) => {
    const next = !line ? word : line.endsWith("-") && at > 0 ? line + word : `${line} ${word}`;
    if (!line || measure(next, size) <= room) line = next;
    else {
      lines.push(line);
      line = word;
    }
  });
  lines.push(line);
  const shown = lines.length > most ? [...lines.slice(0, most - 1), lines.slice(most - 1).join(" ")] : lines;
  return shown.map((one) => cut(one, size, room, measure));
}

/** Clean steps that hold both ends. */
export function ticks(low: number, high: number, about: number): number[] {
  if (low === high) return ticks(Math.min(0, low), low === 0 ? 1 : Math.max(0, high), about);
  const raw = (high - low) / about;
  const size = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].find((one) => one * size >= raw * 0.999)! * size;
  const found: number[] = [];
  for (let at = Math.floor(low / step + 1e-9); at <= Math.ceil(high / step - 1e-9); at++) found.push(Number((at * step).toPrecision(12)));
  return found;
}

/** Moves labels apart as little as possible, in their order, between two ends. */
export function spread(wanted: number[], gap: number, low: number, high: number): number[] {
  const order = wanted.map((at, index) => ({ at, index })).sort((a, b) => a.at - b.at || a.index - b.index);
  const groups: { start: number; items: number[] }[] = [];
  for (const { at, index } of order) {
    groups.push({ start: at, items: [index] });
    for (;;) {
      const last = groups.at(-1)!;
      const before = groups.at(-2);
      const middle = last.items.reduce((sum, item, place) => sum + wanted[item]! - place * gap, 0) / last.items.length;
      last.start = Math.max(low, Math.min(high - (last.items.length - 1) * gap, middle));
      if (!before || before.start + before.items.length * gap <= last.start) break;
      groups.splice(-2, 2, { start: before.start, items: [...before.items, ...last.items] });
    }
  }
  const placed = [...wanted];
  for (const { start, items } of groups) items.forEach((item, place) => { placed[item] = start + place * gap; });
  return placed;
}
