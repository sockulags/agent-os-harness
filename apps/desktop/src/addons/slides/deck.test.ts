import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { SAMPLE_FILES } from "../../fixtures/sample-files";
import { drawSlide, PLACE, readDeck, rewritten, slideBefore, touches, wholeLines, writable } from "./deck";
import { slideEdit, slideNow, wordsIn } from "./follow";

const DECK = SAMPLE_FILES["docs/launch.slides.html"]!;
const picture = async () => "data:image/gif;base64,AA==";

function draw(source: string, index: number) {
  const deck = readDeck(source);
  const node = drawSlide(document.implementation.createHTMLDocument(), deck, index, { picture, media: picture, plays: false })!;
  const find = (selector: string) => node.querySelector(selector)!;
  const place = (element: Element) => deck.slides[index]!.places[Number(element.getAttribute(PLACE))]!;
  return { deck, slide: deck.slides[index]!, node, find, place };
}
function edited(source: string, index: number, selector: string, change: (node: Element) => void) {
  const { slide, find, place } = draw(source, index);
  const node = find(selector);
  change(node);
  return rewritten(slide, place(node), node);
}
const apply = (source: string, changes: { from: number; to: number; insert: Text }[] | null) =>
  [...changes ?? []].reverse().reduce((text, { from, to, insert }) => text.slice(0, from) + insert.toString() + text.slice(to), source);

it("finds the slides and leads each element back to its place in the file", () => {
  const { deck, find, place, slide } = draw(DECK, 1);
  expect(deck.slides.map(({ title }) => title)).toEqual(["The new checkout opens in three steps", "Norway goes first", "We go back if orders fail"]);
  const { from, to } = place(find("strong"));
  expect(slide.source.slice(from, to)).toBe("<strong>5 January</strong>");
  expect(DECK.slice(slide.from, slide.to)).toBe(slide.source);
  expect(readDeck("<p>No slides</p>").slides).toEqual([]);
  expect(readDeck("<section><section>a</section></section>").slides).toHaveLength(1);
});

it("draws one slide without anything that runs or leads away", () => {
  const { node, deck } = draw(`<head><link rel="stylesheet" href="x.css"><meta http-equiv="refresh" content="0"></head><section>one <img src="secret.png"></section><section><script>x()</script><iframe src="x"></iframe><b onclick="x()">b</b><img src="https://example.com/a.png"><img src="a.png"><p>two</p></section>`, 1);
  const page = node.ownerDocument;
  expect(page.querySelector("script, link, iframe, meta[http-equiv]")).toBeNull();
  expect(node.querySelector("b")!.hasAttribute("onclick")).toBe(false);
  expect(page.querySelectorAll("section")).toHaveLength(2);
  expect(page.querySelectorAll("section")[0]!.childNodes).toHaveLength(0);
  expect([...node.querySelectorAll("img")].map((image) => image.getAttribute("src"))).toEqual([null, null]);
  expect(deck.slides[1]!.source).toContain("<script>");
});

it("changes only the words the user changed", () => {
  const source = "<section>\n  <P class='x'>Salt &amp; pepper, <b>2&nbsp;%</b> &mdash; now</P>\n</section>";
  expect(edited(source, 0, "p", (node) => { node.querySelector("b")!.firstChild!.nodeValue = "3\u00a0% < 4"; }))
    .toBe("<section>\n  <P class='x'>Salt &amp; pepper, <b>3\u00a0% &lt; 4</b> &mdash; now</P>\n</section>");
  expect(edited(source, 0, "p", () => undefined)).toBe(source);
  expect(edited(source, 0, "p", (node) => { node.append(document.createElement("br"), "later\u00a0"); })).toContain("— now<br>later </P>");
  expect(edited(source, 0, "p", (node) => { node.querySelector("b")!.remove(); })).toBe("<section>\n  <P class='x'>Salt &amp; pepper,  — now</P>\n</section>");
  expect(edited("<section><ul><li>One<li>Two</ul></section>", 0, "li", (node) => { node.firstChild!.nodeValue = "1"; })).toBe("<section><ul><li>1<li>Two</ul></section>");
});

it("lets the user write in whole pieces of text", () => {
  const { find } = draw(DECK, 2);
  expect(writable(find("b"))).toBe(find("p"));
  expect(writable(draw(DECK, 1).find(".steps"))).toBeNull();
  expect(writable(draw("<section><svg><text>a</text></svg></section>", 0).find("text"))).toBeNull();
});

it("joins what the user wrote with what the agent changed meanwhile", () => {
  const drawn = readDeck(DECK).slides[1]!;
  const mine = drawn.source.replace("Norway goes first", "Norway first");
  const now = DECK.replace("Plan for January", "The plan").replace("19 January", "26 January");
  const result = apply(now, slideEdit(readDeck(now).slides, drawn, mine)!);
  expect(result).toBe(now.replace("Norway goes first", "Norway first"));
  expect(slideEdit(readDeck(now).slides, drawn, drawn.source)).toEqual([]);
});

it("finds what a changed slide was before", () => {
  const before = readDeck("<section>a</section>\n<section>b</section>\n<section>c</section>\n").slides;
  const { slides } = readDeck("<section>a</section>\n<section>new</section>\n<section>B</section>\n<section>c</section>\n");
  const start = before[1]!.from;
  const blocks = [{ fromA: start, toA: before[2]!.from, fromB: start, toB: slides[3]!.from }];
  expect(slideBefore(slides[0]!, slides, before, blocks)).toBe(before[0]);
  expect(slideBefore(slides[1]!, slides, before, blocks)).toBe(before[1]);
  expect(slideBefore(slides[2]!, slides, before, blocks)).toBeNull();
  expect(slideBefore(slides[3]!, slides, before, blocks)).toBe(before[2]);
  expect(slides.map((slide) => touches(slide, blocks[0]!))).toEqual([false, true, true, false]);
  const removed = { fromA: 0, toA: 5, fromB: slides[1]!.from, toB: slides[1]!.from };
  expect(slides.some((slide) => touches(slide, removed))).toBe(false);
});

it("takes the line with the slide, unless something else stands on it", () => {
  const source = "a\n  <section>x</section>\nb";
  const { from, to } = wholeLines(source, readDeck(source).slides[0]!);
  expect(source.slice(0, from) + source.slice(to)).toBe("a\nb");
  const tight = "<section>x</section><section>y</section>";
  expect(wholeLines(tight, readDeck(tight).slides[0]!)).toMatchObject({ from: 0, to: 20 });
});

describe("a change to a slide that is not where it was", () => {
  const [plan, costs, team] = ["<section><h1>Our plan</h1></section>", "<section><h2>Costs this year</h2><p>Rent</p></section>", "<section><h2>Team</h2></section>"];
  const deck = (...slides: string[]) => slides.join("\n");
  const old = readDeck(deck(plan!, costs!, team!)).slides;
  const at = (...slides: string[]) => slideNow(readDeck(deck(...slides)).slides, old[1]!);

  it("is found when others come, go, move or change with it", () => {
    expect(at("<section>new</section>", plan!, costs!, team!)).toBe(2);
    expect(at(costs!, team!)).toBe(0);
    expect(at(team!, plan!, costs!)).toBe(2);
    expect(at(plan!, "<section>all other words</section>", team!)).toBe(1);
    expect(at(plan!, "<section>new</section>", "<section><h2>Costs this year</h2><p>Staff</p></section>", team!)).toBe(2);
  });

  it("goes nowhere when its slide was removed, and keeps the words", () => {
    expect(at(plan!, team!)).toBe(-1);
    const mine = costs!.replace("Rent", "Rent and power");
    expect(slideEdit(readDeck(deck(plan!, team!)).slides, old[1]!, mine)).toBeNull();
    expect(wordsIn(old[1]!, mine)).toBe("Rent and power");
  });

  it("never breaks a tag where two wrote in the same words", () => {
    for (const theirs of ["<section><h2>C</h2></section>", "<section><p>Something else</p></section>", "<section></section>"]) {
      const now = deck(plan!, theirs, team!);
      const changes = slideEdit(readDeck(now).slides, old[1]!, costs!.replace("Costs this year", "New costs"));
      if (changes) expect(readDeck(apply(now, changes)).slides).toHaveLength(3);
      if (changes) expect(apply(now, changes)).not.toMatch(/<\/h2[^>]/);
    }
  });
});
