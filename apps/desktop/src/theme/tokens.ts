/**
 * The look comes from the shadcn preset in `index.css`. A theme file can replace any of its CSS
 * variables without a code change: `{ "light": { "primary": "oklch(…)" }, "dark": { … }, "radius": "0.5rem" }`.
 */

export type TokenGroup = Record<string, string>;

export interface Theme {
  light?: TokenGroup;
  dark?: TokenGroup;
  radius?: string;
}

export type CssVar = readonly [name: string, value: string];

export function kebab(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

// Values go into a stylesheet, so a name or value that could end a declaration or block is dropped.
function vars(group: unknown): CssVar[] {
  if (!group || typeof group !== "object" || Array.isArray(group)) return [];
  return Object.entries(group as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    .map(([key, value]) => [`--${kebab(key)}`, value] as const)
    .filter(([name, value]) => /^--[a-z0-9-]+$/.test(name) && !/[{};<>]/.test(value));
}

function block(selector: string, list: CssVar[]): string {
  return `${selector} {\n${list.map(([name, value]) => `  ${name}: ${value};`).join("\n")}\n}`;
}

/** The override as CSS: light values on `:root`, dark ones on `.dark`. Empty when there is nothing to change. */
export function themeCss(override: unknown): string {
  if (!override || typeof override !== "object") return "";
  const theme = override as Theme;
  const light = [...vars(theme.light), ...vars(theme.radius === undefined ? {} : { radius: theme.radius })];
  const dark = vars(theme.dark);
  return [light.length ? block(":root", light) : "", dark.length ? block(".dark", dark) : ""].filter(Boolean).join("\n\n");
}

const STYLE_ID = "harness-theme";

export function applyTheme(override: unknown, doc: Document = document): void {
  let style = doc.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!style) {
    style = doc.createElement("style");
    style.id = STYLE_ID;
    doc.head.appendChild(style);
  }
  style.textContent = themeCss(override);
}

/** `light` or `dark` is fixed; otherwise the system's choice, followed while the app runs. */
export function followColorScheme(forced: string | null, win: Window = window): () => void {
  const root = win.document.documentElement;
  if (forced === "light" || forced === "dark") {
    root.classList.toggle("dark", forced === "dark");
    return () => undefined;
  }
  const query = win.matchMedia?.("(prefers-color-scheme: dark)");
  const set = () => root.classList.toggle("dark", query?.matches ?? false);
  set();
  query?.addEventListener("change", set);
  return () => query?.removeEventListener("change", set);
}
