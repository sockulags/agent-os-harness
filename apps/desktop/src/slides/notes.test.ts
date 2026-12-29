import { expect, it } from "vitest";

import { drawSlide, readDeck } from "./deck";
import { notesText, withNotes, withoutNotes } from "./notes";

const first = (source: string) => readDeck(source).slides[0]!;
const PLAIN = "<section>\n  <h1>One</h1>\n</section>";
const NOTED = "<section>\n  <h1>One</h1>\n  <aside data-notes hidden>\n    <p>Say <b>hello</b> &amp; wait</p>\n    <p>Then go on</p>\n  </aside>\n</section>";

it("reads the lines that the speaker says", () => {
  expect(notesText(first(NOTED))).toBe("Say hello & wait\nThen go on");
  expect(notesText(first("<section><aside data-notes>\n One\n  two<br>three<ul><li>a<li>b</ul><p></p><div><p>c</p></div></aside></section>"))).toBe("One two\nthree\na\nb\n\nc");
  expect(first(PLAIN).notes).toBeNull();
  expect(first("<section><div><aside data-notes>x</aside></div></section>").notes).toBeNull();
});

it("keeps the notes out of what the slide shows", () => {
  const source = NOTED.replace("  <h1>One</h1>\n", "").replace("</aside>", "</aside>\n  <p>Seen</p>");
  const deck = readDeck(source);
  expect(deck.slides[0]!.title).toBe("Seen");
  expect(deck.slides[0]!.places).toHaveLength(2);
  const node = drawSlide(document.implementation.createHTMLDocument(), deck, 0, { picture: async () => "", media: async () => "", plays: false })!;
  expect(node.querySelector("aside")!.hasAttribute("data-squad-notes")).toBe(true);
  expect(node.ownerDocument.querySelector("style")!.textContent).toContain("[data-squad-notes] { display: none !important; }");
});

it("writes notes, and leaves the slide as it was when they go", () => {
  const written = withNotes(first(PLAIN), "\nMind the <gap> \n\nThen stop\n");
  expect(written).toBe("<section>\n  <h1>One</h1>\n  <aside data-notes hidden>\n    <p>Mind the &lt;gap&gt;</p>\n    <p></p>\n    <p>Then stop</p>\n  </aside>\n</section>");
  expect(notesText(first(written))).toBe("Mind the <gap>\n\nThen stop");
  expect(withNotes(first(written), " \n")).toBe(PLAIN);
  expect(withNotes(first(PLAIN), "  ")).toBe(PLAIN);
  expect(withNotes(first("<section>One</section>"), "a")).toBe("<section>One\n  <aside data-notes hidden>\n    <p>a</p>\n  </aside>\n</section>");
});

it("changes only the lines the user changed", () => {
  const slide = first(NOTED);
  expect(withNotes(slide, "Say hello & wait\nThen go on ")).toBe(NOTED);
  expect(withNotes(slide, "Say hello & wait\nThen stop")).toBe(NOTED.replace("Then go on", "Then stop"));
  expect(withNotes(slide, "Say hello & wait\nBreathe\nThen go on")).toBe(NOTED.replace("wait</p>", "wait</p>\n    <p>Breathe</p>"));
  expect(withNotes(slide, "Start\nSay hello & wait\nThen go on")).toBe(NOTED.replace("<p>Say", "<p>Start</p>\n    <p>Say"));
  expect(withNotes(slide, "Say hello & wait")).toBe(NOTED.replace("\n    <p>Then go on</p>", ""));
  expect(withNotes(slide, "Then go on")).toBe(NOTED.replace("<p>Say <b>hello</b> &amp; wait</p>\n    ", ""));
  expect(withNotes(first("<section><aside data-notes>a<br>b</aside></section>"), "a\nc")).toBe("<section><aside data-notes>\n  <p>a</p>\n  <p>c</p>\n</aside></section>");
});

it("gives the audience a deck without the notes", () => {
  const source = `<body>\n${NOTED}\n${PLAIN}\n${NOTED.replace("Then go on", "Secret")}\n</body>`;
  const sent = withoutNotes(readDeck(source));
  for (const word of ["data-notes", "hello", "Secret"]) expect(sent).not.toContain(word);
  expect(readDeck(sent).slides.map(({ title }) => title)).toEqual(["One", "One", "One"]);
});
