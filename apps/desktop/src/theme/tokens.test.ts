import { describe, expect, it } from "vitest";

import { applyTheme, followColorScheme, themeCss } from "./tokens";

describe("theme override", () => {
  it("writes light values on :root and dark values on .dark, by the preset's variable names", () => {
    const css = themeCss({ light: { primary: "#123456", mutedForeground: "#777" }, dark: { primary: "#abcdef" }, radius: "0.5rem" });
    expect(css).toContain(":root {\n  --primary: #123456;\n  --muted-foreground: #777;\n  --radius: 0.5rem;\n}");
    expect(css).toContain(".dark {\n  --primary: #abcdef;\n}");
  });

  it("changes the look when a value changes, without code changes", () => {
    applyTheme({ light: { primary: "#123456" } });
    expect(document.getElementById("harness-theme")?.textContent).toContain("--primary: #123456;");
    applyTheme(null);
    expect(document.getElementById("harness-theme")?.textContent).toBe("");
  });

  it("drops names and values that could break out of the stylesheet", () => {
    const css = themeCss({ light: { primary: "red; } body { display: none", "x;y": "1" } });
    expect(css).not.toContain("display: none");
    expect(css).not.toContain("x;y");
  });

  it("follows a forced theme from the address", () => {
    followColorScheme("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    followColorScheme("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
});
