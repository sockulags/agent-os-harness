import type { Theme } from "./pack";

/** Fonts with the same widths, for a computer that has no Office. */
const ALIKE: Record<string, string[]> = {
  calibri: ["Carlito"], "calibri light": ["Calibri", "Carlito"], cambria: ["Caladea"], arial: ["Helvetica", "Liberation Sans"], "times new roman": ["Times", "Liberation Serif"],
  "courier new": ["Courier", "Liberation Mono"], "arial narrow": ["Arial"], aptos: ["Segoe UI"], "aptos display": ["Aptos", "Segoe UI"], "segoe ui light": ["Segoe UI"], "segoe ui semibold": ["Segoe UI"], georgia: ["Gelasio"],
};
/** How tall a line of a font is without any setting, as a part of its size. */
const LINE: Record<string, number> = {
  calibri: 1.22, "calibri light": 1.22, cambria: 1.17, arial: 1.15, "times new roman": 1.15, georgia: 1.14, verdana: 1.215, "segoe ui": 1.33, "segoe ui light": 1.33, "segoe ui semibold": 1.33,
  "trebuchet ms": 1.16, "century gothic": 1.23, garamond: 1.125, "courier new": 1.13, consolas: 1.17, "franklin gothic book": 1.13, "franklin gothic medium": 1.13, "gill sans mt": 1.16, "open sans": 1.36,
  roboto: 1.17, poppins: 1.5, "tw cen mt": 1.09, "palatino linotype": 1.35, "helvetica neue": 1.19, helvetica: 1.15, "arial black": 1.41,
};
const SYMBOLS = /^(wingdings|webdings|symbol|zapf dingbats|marlett)/i;
const SERIF = /times|georgia|garamond|cambria|roman|palatino|century schoolbook|book antiqua|bookman|didot|bodoni|constantia|rockwell|baskerville|(^|\s)serif|merriweather|playfair|lora/i;
const MONO = /courier|consolas|mono|menlo|lucida console/i;

export function fontName(name: string, theme: Theme | null): string {
  if (name.startsWith("+mj")) return theme?.major ?? "Calibri";
  if (name.startsWith("+mn")) return theme?.minor ?? "Calibri";
  return name;
}

/** The name comes from the file and goes into CSS, so only plain letters stay. */
export function fontStack(name: string): string {
  const clean = name.replace(/[^\p{L}\p{N} ._-]/gu, "").trim();
  const names = [clean, ...ALIKE[clean.toLowerCase()] ?? []].filter(Boolean).map((one) => /^[a-z][a-z\d-]*$/i.test(one) ? one : `"${one}"`);
  return [...names, MONO.test(clean) ? "monospace" : SERIF.test(clean) && !/sans/i.test(clean) ? "serif" : "sans-serif"].join(", ");
}

export function fontCss(name: string): string {
  return name.startsWith("+mj") ? "var(--heading-font)" : name.startsWith("+mn") ? "var(--body-font)" : fontStack(name);
}

export const lineOf = (name: string) => LINE[name.toLowerCase()] ?? 1.2;
export const isSymbols = (name: string | undefined) => !!name && SYMBOLS.test(name);

const DINGS: Record<string, string> = {
  "§": "▪", n: "■", q: "❑", l: "●", o: "□", p: "◻", r: "❑", s: "⬧", t: "⬧", u: "◆", v: "❖", w: "⬥", "¡": "○", "¢": "●", "¤": "◉", "¨": "◻", "ª": "✦", "«": "★",
  "Ø": "➢", "à": "→", "ß": "←", "á": "↑", "â": "↓", "è": "➔", "ð": "⇨", "ü": "✓", "û": "✗", "þ": "☑", "ý": "☒", J: "☺", K: "😐", L: "☹", "(": "☎", "*": "✉", "F": "☞", "Ä": "↗", "·": "•",
};
/** Letters that a symbol font draws as signs, as the signs themselves. */
export const symbols = (text: string) => [...text].map((one) => {
  const code = one.codePointAt(0)!;
  const plain = code >= 0xf000 && code <= 0xf0ff ? String.fromCharCode(code - 0xf000) : one;
  return DINGS[plain] ?? (plain === " " ? plain : "•");
}).join("");
