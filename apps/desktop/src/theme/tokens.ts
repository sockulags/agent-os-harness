/**
 * Turns a design document in Basis's `design-system.json` format into CSS custom properties.
 * The path-to-variable rules are copied from basis-design (shared/tokens.ts and design.ts) so
 * a theme made in Basis drops in unchanged, without depending on Basis itself.
 */

export type TokenGroup = Record<string, string>;

export interface Design {
  $schemaVersion: 1;
  name: string;
  description: string;
  color: { light: TokenGroup; dark: TokenGroup };
  typography: {
    fontImports: string[];
    family: TokenGroup;
    size: TokenGroup;
    weight: TokenGroup;
    leading: TokenGroup;
    tracking: TokenGroup;
  };
  space: TokenGroup;
  radius: TokenGroup;
  border: TokenGroup;
  shadow: TokenGroup;
  motion: { duration: TokenGroup; ease: TokenGroup };
  focus: TokenGroup;
  opacity: TokenGroup;
  components: Record<string, Record<string, string>>;
}

export type CssVar = readonly [name: string, value: string];

export function kebab(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

function entries(prefix: string, record: TokenGroup): CssVar[] {
  return Object.entries(record).map(([key, value]) => [`--${prefix}-${kebab(key)}`, value] as const);
}

// Values go into a stylesheet, so anything that could end a declaration or block is dropped.
function safe(vars: CssVar[]): CssVar[] {
  return vars.filter(([, value]) => typeof value === "string" && !/[{};<>]/.test(value));
}

export function colorVars(design: Design, theme: "light" | "dark"): CssVar[] {
  return safe(entries("color", design.color[theme]));
}

export function baseVars(design: Design): CssVar[] {
  const type = design.typography;
  const groups: [string, TokenGroup][] = [
    ["font", type.family],
    ["text", type.size],
    ["weight", type.weight],
    ["leading", type.leading],
    ["tracking", type.tracking],
    ["space", design.space],
    ["radius", design.radius],
    ["border", design.border],
    ["shadow", design.shadow],
    ["duration", design.motion.duration],
    ["ease", design.motion.ease],
    ["focus", design.focus],
    ["opacity", design.opacity],
  ];
  const components = Object.entries(design.components).flatMap(([component, tokens]) =>
    Object.entries(tokens)
      .filter(([key]) => !(component === "tabs" && key === "variant"))
      .map(([key, value]) => [`--${kebab(component)}-${kebab(key)}`, value] as const),
  );
  return safe([...groups.flatMap(([prefix, tokens]) => entries(prefix, tokens)), ...components]);
}

function block(selector: string, vars: CssVar[], indent = ""): string {
  const body = vars.map(([name, value]) => `${indent}  ${name}: ${value};`).join("\n");
  return `${indent}${selector} {\n${body}\n${indent}}`;
}

/** Light by default, dark through data-theme="dark" or the system preference. */
export function themeCss(design: Design): string {
  return [
    block(":root", [...baseVars(design), ...colorVars(design, "light")]),
    block('[data-theme="dark"]', colorVars(design, "dark")),
    `@media (prefers-color-scheme: dark) {\n${block(':root:not([data-theme="light"])', colorVars(design, "dark"), "  ")}\n}`,
  ].join("\n\n");
}

/** Values from `override` win, group by group, so a partial file changes only what it names. */
export function mergeDesign(base: Design, override: unknown): Design {
  if (!override || typeof override !== "object") return base;
  const merge = (a: unknown, b: unknown): unknown => {
    if (b === undefined) return a;
    if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
      const out: Record<string, unknown> = { ...(a as Record<string, unknown>) };
      for (const [key, value] of Object.entries(b as Record<string, unknown>)) {
        out[key] = merge(out[key], value);
      }
      return out;
    }
    return b;
  };
  return merge(base, override) as Design;
}

const STYLE_ID = "harness-theme";

export function applyTheme(design: Design, doc: Document = document): void {
  let style = doc.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!style) {
    style = doc.createElement("style");
    style.id = STYLE_ID;
    doc.head.appendChild(style);
  }
  style.textContent = themeCss(design);
}
