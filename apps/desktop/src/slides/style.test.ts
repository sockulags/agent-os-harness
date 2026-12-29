import { expect, it } from "vitest";

import { applied, asStyle, logoChange, startingStyles, styleBlock, styleChange } from "./style";
import { readDeck } from "./deck";

const LOGO = "data:image/png;base64,AA==";

it("gives a deck another style and leaves the rest of the file alone", async () => {
  const styles = await startingStyles();
  expect(styles.map(({ source }) => styleBlock(source)!.name)).toEqual(["Signal", "Harbor", "Almanac"]);
  const [signal, harbor] = styles.map(({ source }) => source) as [string, string];
  const change = styleChange(signal, harbor)!;
  const changed = applied(signal, change);
  expect(styleBlock(changed)!.text).toBe(styleBlock(harbor)!.text);
  expect(changed.replace(styleBlock(changed)!.text, () => styleBlock(signal)!.text)).toBe(signal);
  expect(styleChange("<style>a{}</style><section></section>", harbor)).toBeNull();
});

it("offers the same layouts and variables in every style", async () => {
  const shape = (source: string) => ({
    slides: readDeck(source).page.body.innerHTML.replace(/>[^<]+</g, "><").replace(/ (?:src|alt)="[^"]*"/g, ""),
    names: ["paper", "ink", "soft", "line", "accent", "on-accent", "head", "body", "series-1", "series-5", "logo", "logo-dark"].every((name) => source.includes(`--${name}:`)),
  });
  const [first, ...rest] = (await startingStyles()).map(({ source }) => shape(source));
  expect(first!.names).toBe(true);
  for (const one of rest) expect(one).toEqual(first);
});

it("keeps the deck's logo when the next style has none", async () => {
  const [signal, harbor] = (await startingStyles()).map(({ source }) => source) as [string, string];
  const dark = applied(signal, logoChange(signal, "--logo-dark", `${LOGO}#dark`)!);
  const both = applied(dark, logoChange(dark, "--logo", LOGO)!);
  const { insert } = styleChange(both, harbor)!;
  expect(insert).toContain(`--logo: url("${LOGO}");`);
  expect(insert).toContain(`--logo-dark: url("${LOGO}#dark");`);
  const own = applied(harbor, logoChange(harbor, "--logo", "data:,own")!);
  expect(styleChange(both, own)!.insert).toBe(styleBlock(own)!.text);
});

it("makes a style of a deck: each layout once, with pictures that are still found", async () => {
  const deck = `<style data-style="Mine"></style>\n<section class="title">a</section>\n<section class="points">b</section>\n<section class="points">c</section>\n<section class="picture"><img alt="" src="../img/a b.png"><img src='big.png'><img src="data:,x"></section>\n`;
  const project = await asStyle(deck, "docs/plan.slides.html", false, async () => "");
  expect(readDeck(project).slides).toHaveLength(3);
  expect(project).toContain('src="img/a%20b.png"');
  expect(project).toContain('src="docs/big.png"');
  const everywhere = await asStyle(deck, "docs/plan.slides.html", true, async (path) => path === "big.png" ? "x".repeat(400_000) : LOGO);
  expect(everywhere).toContain(`src="${LOGO}"><img src=""><img src="data:,x">`);
});
