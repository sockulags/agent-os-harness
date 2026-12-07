import { describe, expect, it } from "vitest";

import defaultDesign from "./design-system.json";
import { applyTheme, baseVars, colorVars, type Design, mergeDesign, themeCss } from "./tokens";

const design = defaultDesign as Design;

describe("theme tokens", () => {
  it("maps Basis paths to the same CSS variables as Basis", () => {
    const vars = new Map([...baseVars(design), ...colorVars(design, "light")]);
    expect(vars.get("--color-primary")).toBe(design.color.light.primary);
    expect(vars.get("--color-surface-sunken")).toBe(design.color.light.surfaceSunken);
    expect(vars.get("--text-2xl")).toBe(design.typography.size["2xl"]);
    expect(vars.get("--badge-padding-x")).toBe(design.components.badge?.paddingX);
    expect(vars.has("--tabs-variant")).toBe(false);
  });

  it("has light and dark values for every color role", () => {
    expect(Object.keys(design.color.dark).sort()).toEqual(Object.keys(design.color.light).sort());
    const css = themeCss(design);
    expect(css).toContain('[data-theme="dark"]');
    expect(css).toContain("prefers-color-scheme: dark");
  });

  it("changes the look when a token value changes, without code changes", () => {
    const changed = mergeDesign(design, { color: { light: { primary: "#123456" } } });
    applyTheme(changed);
    const css = document.getElementById("harness-theme")?.textContent ?? "";
    expect(css).toContain("--color-primary: #123456;");
    expect(css).toContain(`--color-text: ${design.color.light.text};`);
  });

  it("drops values that could break out of the stylesheet", () => {
    const hostile = mergeDesign(design, { color: { light: { primary: "red; } body { display: none" } } });
    expect(themeCss(hostile)).not.toContain("display: none");
  });
});
