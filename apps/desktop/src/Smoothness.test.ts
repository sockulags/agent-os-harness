import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { PANEL, RAISED } from "./lib/glass";

// The user felt the whole window stutter while threads worked. These keep the causes out.
it("the working meter animates on the compositor, never through layout", () => {
  const css = readFileSync(resolve(__dirname, "index.css"), "utf8");
  const keyframes = /@keyframes meter\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
  expect(keyframes).toContain("transform");
  expect(keyframes).not.toMatch(/\b(height|width|top|margin)\s*:/);
});

it("panels that nothing scrolls behind do not blur their backdrop", () => {
  expect(RAISED).not.toContain("backdrop-");
  expect(PANEL).not.toContain("backdrop-");
});
