import { expect, it } from "vitest";

import { beside } from "./media";
import { addressOf, fileName, mediaFolder, ready } from "./pictures";

it("names a file so that the deck, Windows and Git can hold it, and finds it again", () => {
  expect(fileName("image.png", "png")).toBe("picture.png");
  expect(fileName("Räksmörgås (1) #2.JPG", "jpg")).toBe("Räksmörgås-1-2.jpg");
  expect(fileName("???.png", "png")).toBe("picture.png");
  const deck = "docs/Q1 100% #plan.slides.html";
  const path = `${mediaFolder(deck)}/Räk-1.png`;
  expect(path).toBe("docs/Q1 100% #plan-media/Räk-1.png");
  expect(addressOf(deck, path)).toBe("Q1%20100%25%20%23plan-media/Räk-1.png");
  expect(beside(deck, addressOf(deck, path))).toBe(path);
  expect(beside("a/b.slides.html", "../50%.png?x#y")).toBe("50%.png");
});

it("takes sound as it is and refuses what a slide cannot show", async () => {
  expect(await ready(new File(["a"], "Theme song.M4A"))).toMatchObject({ kind: "sound", name: "Theme-song.m4a" });
  await expect(ready(new File(["a"], "notes.txt", { type: "text/plain" }))).rejects.toThrow("notes.txt is not a picture, video or sound");
});
