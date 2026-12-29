import type { Theme } from "./pack";
import { kids, num, text } from "./xml";

export interface Color { rgb: [number, number, number]; alpha: number; /** The variable in the slides that holds this color. */ name?: string }

/** What a color or a picture is looked up in. */
export interface Look { theme: Theme | null; map: Record<string, string>; /** The color that a style of the theme is filled with. */ ph?: Color | null }

export const VARIABLES: Record<string, string> = {
  dk1: "--dark-1", lt1: "--light-1", dk2: "--dark-2", lt2: "--light-2", hlink: "--link", folHlink: "--link-seen",
  accent1: "--accent-1", accent2: "--accent-2", accent3: "--accent-3", accent4: "--accent-4", accent5: "--accent-5", accent6: "--accent-6",
};
const PRESET: Record<string, string> = {
  black: "000000", white: "ffffff", red: "ff0000", green: "008000", blue: "0000ff", yellow: "ffff00", gray: "808080", grey: "808080", orange: "ffa500",
  cyan: "00ffff", magenta: "ff00ff", ltGray: "d3d3d3", dkGray: "a9a9a9", dkBlue: "00008b", ltBlue: "add8e6", dkGreen: "006400", ltGreen: "90ee90", dkRed: "8b0000",
  navy: "000080", purple: "800080", teal: "008080", silver: "c0c0c0", maroon: "800000", olive: "808000", lime: "00ff00", pink: "ffc0cb", brown: "a52a2a", gold: "ffd700",
  windowText: "000000", window: "ffffff", btnFace: "f0f0f0", highlight: "0078d7", highlightText: "ffffff",
};

const hex = (value: string | null | undefined): [number, number, number] =>
  /^[\da-f]{6}$/i.test(value ?? "") ? [0, 2, 4].map((at) => parseInt(value!.slice(at, at + 2), 16)) as [number, number, number] : [0, 0, 0];
const clamp = (value: number, top = 1) => Math.max(0, Math.min(top, value));
const linear = (value: number) => (value /= 255) <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const gamma = (value: number) => 255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);

function toHsl([r, g, b]: number[]): [number, number, number] {
  const [x, y, z] = [r! / 255, g! / 255, b! / 255];
  const top = Math.max(x, y, z);
  const low = Math.min(x, y, z);
  const l = (top + low) / 2;
  const d = top - low;
  if (!d) return [0, 0, l];
  const h = top === x ? (y - z) / d + (y < z ? 6 : 0) : top === y ? (z - x) / d + 2 : (x - y) / d + 4;
  return [h * 60, l > 0.5 ? d / (2 - top - low) : d / (top + low), l];
}
function fromHsl(h: number, s: number, l: number): [number, number, number] {
  const a = s * Math.min(l, 1 - l);
  const at = (n: number) => { const k = (n + h / 30) % 12; return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
  return [at(0), at(8), at(4)];
}

/** A color such as `srgbClr` or `schemeClr`, with what makes it lighter, darker or thinner. */
export function readColor(node: Element | null | undefined, look: Look, depth = 0): Color | null {
  if (!node || depth > 4) return null;
  const value = text(node, "val");
  let color: Color;
  if (node.localName === "srgbClr") color = { rgb: hex(value), alpha: 1 };
  else if (node.localName === "sysClr") color = { rgb: hex(text(node, "lastClr") ?? PRESET[value ?? ""]), alpha: 1 };
  else if (node.localName === "prstClr") color = { rgb: hex(PRESET[value ?? ""] ?? PRESET[(value ?? "").replace(/^(med|dark|light)/, "")]), alpha: 1 };
  else if (node.localName === "scrgbClr") color = { rgb: ["r", "g", "b"].map((name) => gamma(clamp((num(node, name) ?? 0) / 100000))) as Color["rgb"], alpha: 1 };
  else if (node.localName === "hslClr") color = { rgb: fromHsl((num(node, "hue") ?? 0) / 60000, clamp((num(node, "sat") ?? 0) / 100000), clamp((num(node, "lum") ?? 0) / 100000)), alpha: 1 };
  else if (node.localName === "schemeClr") {
    if (value === "phClr") color = look.ph ? { ...look.ph } : { rgb: [0, 0, 0], alpha: 1 };
    else {
      const name = look.map[value ?? ""] ?? value ?? "";
      const base = readColor(look.theme?.colors[name], look, depth + 1);
      if (!base) return null;
      color = { rgb: base.rgb, alpha: base.alpha, name: VARIABLES[name] };
    }
  } else return null;
  for (const change of kids(node)) {
    const amount = (num(change, "val") ?? 0) / 100000;
    const kind = change.localName;
    if (kind === "alpha") { color.alpha = clamp(amount); continue; }
    if (kind === "alphaMod") { color.alpha = clamp(color.alpha * amount); continue; }
    if (kind === "alphaOff") { color.alpha = clamp(color.alpha + amount); continue; }
    let { rgb } = color;
    if (kind === "tint" || kind === "shade") rgb = rgb.map((one) => gamma(kind === "tint" ? linear(one) * amount + 1 - amount : linear(one) * amount)) as Color["rgb"];
    else if (kind === "gray") rgb = [1, 1, 1].map(() => rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114) as Color["rgb"];
    else if (kind === "inv") rgb = rgb.map((one) => 255 - one) as Color["rgb"];
    else if (/^(lum|sat|hue)(Mod|Off)?$/.test(kind)) {
      const hsl = toHsl(rgb);
      const at = kind.startsWith("hue") ? 0 : kind.startsWith("sat") ? 1 : 2;
      const plain = at === 0 ? (num(change, "val") ?? 0) / 60000 : amount;
      hsl[at] = kind.endsWith("Mod") ? hsl[at] * amount : kind.endsWith("Off") ? hsl[at] + plain : plain;
      rgb = fromHsl(((hsl[0] % 360) + 360) % 360, clamp(hsl[1]), clamp(hsl[2]));
    } else continue;
    color = { rgb, alpha: color.alpha };
  }
  return color;
}

/** The first color inside a fill or a list of colors. */
export const colorIn = (node: Element | null | undefined, look: Look) => {
  for (const child of kids(node)) { const color = readColor(child, look); if (color) return color; }
  return null;
};

export function css({ rgb, alpha, name }: Color): string {
  if (name && alpha === 1) return `var(${name})`;
  const parts = rgb.map((one) => Math.round(clamp(one, 255)));
  return alpha === 1 ? `#${parts.map((one) => one.toString(16).padStart(2, "0")).join("")}` : `rgb(${parts.join(" ")} / ${Number(alpha.toFixed(3))})`;
}
