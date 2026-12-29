import { ChangeSet } from "@codemirror/state";
import { Text } from "@codemirror/state";
import { expect, it } from "vitest";

import { readDeck } from "./deck";
import { movedTo, moveSlide } from "./order";

const move = (source: string, from: number, to: number) =>
  ChangeSet.of(moveSlide(source, readDeck(source).slides, from, to), source.length).apply(Text.of(source.split("\n"))).toString();
const deck = (...names: string[]) => `<body>\n\n${names.map((name) => `<section>\n  ${name}\n</section>`).join("\n\n")}\n\n</body>`;

it("moves a slide anywhere and leaves the rest of the file alone", () => {
  const names = ["a", "b", "c", "d"];
  for (let from = 0; from < 4; from++) for (let to = 0; to < 4; to++) {
    const order = names.filter((_, index) => index !== from);
    order.splice(to, 0, names[from]!);
    expect(move(deck(...names), from, to), `${from} to ${to}`).toBe(deck(...order));
    names.forEach((name, at) => expect(order[movedTo(at, from, to)]).toBe(name));
  }
});

it("takes the comment above a slide along", () => {
  const source = "<body>\n<!-- The plan -->\n<section>a</section> <!-- end of a -->\n\n<!-- Two -->\n<!-- lines -->\n<section>b</section>\n</body>";
  expect(move(source, 1, 0)).toBe("<body>\n<!-- Two -->\n<!-- lines -->\n<section>b</section>\n\n<!-- The plan -->\n<section>a</section> <!-- end of a -->\n\n\n</body>");
  expect(move("<section>a</section><section>b</section>", 0, 1)).toBe("<section>b</section>\n\n<section>a</section>");
});
