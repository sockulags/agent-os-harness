import { expect, it } from "vitest";

import { readDeck } from "./deck";
import { applied, baseStyle, logoChange, sameLook, styleBlock, styleChange } from "./style";

const LOGO = "data:image/png;base64,AA==";
const OTHER = `<style data-style="Other">\n  :root { --paper: #fff; --logo: none; --logo-dark: var(--logo); }\n</style>\n<section class="title"><h1>Other</h1></section>`;

it("gives a deck another style and leaves the rest of the file alone", async () => {
  const base = await baseStyle();
  const changed = applied(base, styleChange(base, OTHER)!);
  expect(styleBlock(changed)!.text).toBe(styleBlock(OTHER)!.text);
  expect(changed.replace(styleBlock(changed)!.text, () => styleBlock(base)!.text)).toBe(base);
  expect(styleChange("<style>a{}</style><section></section>", base)).toBeNull();
  expect(sameLook(styleBlock(base)!.text, styleBlock(base)!.text.replace('"Squad"', '"Mine"'))).toBe(true);
  expect(sameLook(styleBlock(base)!.text, styleBlock(OTHER)!.text)).toBe(false);
});

it("has every layout and variable in the base style", async () => {
  const base = await baseStyle();
  for (const name of ["paper", "ink", "soft", "line", "accent", "on-accent", "head", "body", "series-1", "series-5", "logo", "logo-dark"]) expect(base).toContain(`--${name}:`);
  expect(readDeck(base).slides).toHaveLength(11);
});

it("keeps the deck's logo when the next style has none", async () => {
  const base = await baseStyle();
  const dark = applied(base, logoChange(base, "--logo-dark", `${LOGO}#dark`)!);
  const both = applied(dark, logoChange(dark, "--logo", LOGO)!);
  const { insert } = styleChange(both, OTHER)!;
  expect(insert).toContain(`--logo: url("${LOGO}");`);
  expect(insert).toContain(`--logo-dark: url("${LOGO}#dark");`);
  const own = applied(OTHER, logoChange(OTHER, "--logo", "data:,own")!);
  expect(styleChange(both, own)!.insert).toBe(styleBlock(own)!.text);
});
