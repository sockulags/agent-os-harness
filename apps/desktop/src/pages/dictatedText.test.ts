import { expect, it } from "vitest";

import { DictatedText } from "./dictatedText";

/** `|` is the caret, and two of them mark what is between. */
function field(marked: string) {
  const [before = "", middle, after] = marked.split("|");
  const value = marked.replaceAll("|", "");
  const seen = { value, start: before.length, end: before.length + (after === undefined ? 0 : middle!.length) };
  const text = new DictatedText(value, {
    selection: () => [seen.start, seen.end],
    write: (next, caret) => { seen.value = next; seen.start = seen.end = caret; },
  });
  const shown = () => `${seen.value.slice(0, seen.start)}|${seen.value.slice(seen.start)}`;
  const type = (next: string) => {
    seen.start = seen.end = next.indexOf("|");
    seen.value = next.replace("|", "");
    text.edited(seen.value);
  };
  /** What the microphone reports when a sentence is over. */
  const settle = (sentence: string) => { text.hearing(sentence); text.hearing(""); text.hear(sentence); };
  return { text, seen, shown, type, settle };
}

it("replaces words that change, and goes on after them", () => {
  const { text, shown, settle } = field("|");
  text.hearing("Kolla");
  text.hearing("Kolla varför bilden");
  expect(shown()).toBe("Kolla varför bilden|");
  expect(text.spoken()).toMatchObject({ from: 0, heard: 0, to: 19 });
  settle("Kolla varför bilden hoppar.");
  text.hearing("Och");
  expect(shown()).toBe("Kolla varför bilden hoppar. Och|");
  expect(text.spoken()).toMatchObject({ from: 0, heard: 28, to: 31 });
});

it("writes at the caret with spaces around, and over what is marked", () => {
  const middle = field("Före| efter");
  middle.settle("mitt i");
  expect(middle.shown()).toBe("Före mitt i| efter");
  const tight = field("Före |efter");
  tight.settle("mitt i");
  expect(tight.shown()).toBe("Före mitt i| efter");
  const marked = field("Byt |detta| ord");
  marked.settle("det här");
  expect(marked.shown()).toBe("Byt det här| ord");
});

it("leaves nothing behind when it was only noise", () => {
  const { text, shown } = field("Före|efter");
  text.hearing("Hm");
  text.hearing("");
  expect(shown()).toBe("Före|efter");
  expect(text.spoken()).toBeNull();
});

it("goes on where the user has moved the caret", () => {
  const { shown, settle, seen } = field("|");
  settle("Sist.");
  seen.start = seen.end = 0;
  settle("Först.");
  expect(shown()).toBe("Först.| Sist.");
});

it("keeps what the user types before and after the words on their way", () => {
  const { text, type, shown, settle } = field("rad|");
  text.hearing("ett två");
  type("En |rad ett två");
  text.hearing("ett två tre");
  expect(shown()).toBe("En |rad ett två tre");
  type("En rad ett två tre!|");
  settle("ett, två, tre");
  expect(shown()).toBe("En rad ett, två, tre!|");
  settle("Fyra.");
  expect(shown()).toBe("En rad ett, två, tre! Fyra.|");
});

it("lets the user's change to unfinished words win over the rest of them", () => {
  const { text, type, shown } = field("|");
  const began = text.begin();
  text.hearing("ett två");
  type("ett tv|");
  expect(text.isCurrent(began)).toBe(false);
  text.hear("ett två tre", began);
  expect(shown()).toBe("ett tv|");
  text.hearing("fyra");
  expect(shown()).toBe("ett tv fyra|");
});
