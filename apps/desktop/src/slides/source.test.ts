import { expect, it } from "vitest";

import { readDeck } from "./deck";
import { appended, doubled, shape, withAttribute, withStyle, without } from "./source";

const slide = (html: string) => readDeck(`<body>${html}</body>`).slides[0]!;
const styled = (html: string, styles: Record<string, string | null>) => {
  const { source, places } = slide(`<section>${html}</section>`);
  return withStyle(source, places[1]!, styles).slice("<section>".length, -"</section>".length);
};

it("changes only the declaration it is about", () => {
  expect(styled("<p>a</p>", { translate: "1px 2px" })).toBe('<p style="translate: 1px 2px">a</p>');
  expect(styled("<p  class=a data-x='>' >a</p>", { left: "4px" })).toBe("<p  class=a data-x='>' style=\"left: 4px\" >a</p>");
  expect(styled('<img src=a.png/>', { width: "4px" })).toBe('<img src=a.png/ style="width: 4px">');
  expect(styled('<img src="a.png" />', { width: "4px" })).toBe('<img src="a.png" style="width: 4px" />');
  expect(styled("<p STYLE='color:red;LEFT : 1px !important ;top:2px'>a</p>", { left: "4px" })).toBe("<p STYLE='color:red;LEFT : 4px !important ;top:2px'>a</p>");
  expect(styled('<p style="color: red;">a</p>', { left: "4px", top: "5px" })).toBe('<p style="color: red; left: 4px; top: 5px;">a</p>');
  expect(styled("<p style=color:red>a</p>", { left: "4px" })).toBe('<p style="color:red; left: 4px">a</p>');
  expect(styled("<p style>a</p>", { left: "4px" })).toBe('<p style="left: 4px">a</p>');
});

it("is not misled by what stands in quotes and brackets", () => {
  const image = 'background: url(&quot;data:x;left:1px&quot;)';
  expect(styled(`<p style="${image}">a</p>`, { left: "4px" })).toBe(`<p style="${image}; left: 4px">a</p>`);
  expect(styled('<p style="--left: 1px; margin-left: 2px">a</p>', { left: "4px" })).toBe('<p style="--left: 1px; margin-left: 2px; left: 4px">a</p>');
});

it("leaves no trace when a declaration goes", () => {
  expect(styled('<p id="a" style="translate: 1px 2px">a</p>', { translate: null })).toBe('<p id="a">a</p>');
  expect(styled('<p style="color: red; translate: 1px 2px; top: 1px">a</p>', { translate: null })).toBe('<p style="color: red; top: 1px">a</p>');
  expect(styled('<p style="color: red; translate: 1px 2px">a</p>', { translate: null })).toBe('<p style="color: red;">a</p>');
  expect(styled("<p>a</p>", { translate: null })).toBe("<p>a</p>");
});

it("sets, changes and takes away an attribute", () => {
  const change = (html: string, name: string, value: string | null) => {
    const { source, places } = slide(`<section>${html}</section>`);
    return withAttribute(source, places[1]!, name, value).slice("<section>".length, -"</section>".length);
  };
  expect(change("<img src=a>", "alt", 'a "b" & <c>')).toBe('<img src=a alt="a &quot;b&quot; &amp; &lt;c>">');
  expect(change("<img alt='it' src=a>", "alt", "it's")).toBe('<img alt="it\'s" src=a>');
  expect(change("<video src=a></video>", "data-sound", "")).toBe("<video src=a data-sound></video>");
  expect(change("<video data-sound src=a></video>", "data-sound", null)).toBe("<video src=a></video>");
});

it("puts new things last, on lines of their own", () => {
  expect(appended(slide("<section><p>a</p></section>"), "<img>")).toBe("<section><p>a</p><img></section>");
  expect(appended(slide("<section>\n    <p>a</p>\n  </section>"), "<img>")).toBe("<section>\n    <p>a</p>\n    <img>\n  </section>");
  expect(appended(slide("  <section>\n  </section>"), "<img>")).toBe("<section>\n    <img>\n  </section>");
});

it("takes away and doubles an element with its line", () => {
  const list = slide("<section>\n  <ul>\n    <li>a <b>b</b></li>\n    <li>c</li>\n  </ul>\n</section>");
  expect(without(list, list.places[2]!)).toBe("<section>\n  <ul>\n    <li>c</li>\n  </ul>\n</section>");
  const twice = doubled(list, 2);
  expect(twice.source).toBe("<section>\n  <ul>\n    <li>a <b>b</b></li>\n    <li>a <b>b</b></li>\n    <li>c</li>\n  </ul>\n</section>");
  expect(slide(twice.source).places[twice.place]).toMatchObject({ from: list.source.indexOf("    <li>c") + 4 });
  expect(doubled(slide("<section><i>a</i>b</section>"), 1).source).toBe("<section><i>a</i><i>a</i>b</section>");
});

it("knows a slide whose words changed and not one with other parts", () => {
  expect(shape(slide("<section><p>a</p></section>"))).toBe(shape(slide('<section id="x"><p>other</p></section>')));
  expect(shape(slide("<section><p>a</p></section>"))).not.toBe(shape(slide("<section><h2>a</h2></section>")));
});
