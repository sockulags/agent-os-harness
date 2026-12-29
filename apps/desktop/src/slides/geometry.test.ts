import { expect, it } from "vitest";

import { around, freePlace, moved, resized, targets } from "./geometry";

const margins = { left: 88, right: 88, top: 72, bottom: 72 };
const box = { x: 100, y: 200, width: 200, height: 100 };

it("snaps to the middle, the margins and other things, and only when near", () => {
  const lines = targets(margins, [{ x: 700, y: 400, width: 100, height: 100 }]);
  expect(moved(box, 442, 0, lines, 10)).toMatchObject({ box: { x: 540 }, guides: [{ axis: "x", at: 640, from: 0, to: 720 }] });
  expect(moved(box, -9, 0, lines, 10).box.x).toBe(88);
  expect(moved(box, 595, 104, lines, 10)).toMatchObject({ box: { x: 700, y: 300 }, guides: [{ axis: "x", at: 700, from: 300, to: 500 }, { axis: "y", at: 400 }] });
  expect(moved(box, 310, 0, lines, 10)).toMatchObject({ box: { x: 410 }, guides: [] });
  expect(moved(box, 442, 0, null, 10).box.x).toBe(542);
});

it("never loses a thing outside the slide", () => {
  expect(moved(box, 5000, -5000, null, 0).box).toMatchObject({ x: 1256, y: -76 });
});

it("pulls sides, and keeps the shape when asked", () => {
  expect(resized(box, { x: -1, y: 0 }, -50, 30, false, null, 0).box).toEqual({ x: 50, y: 200, width: 250, height: 100 });
  expect(resized(box, { x: 1, y: 1 }, 200, 100, true, null, 0).box).toEqual({ x: 100, y: 200, width: 400, height: 200 });
  const { box: up } = resized(box, { x: -1, y: -1 }, -100, 0, true, null, 0);
  expect(up.width / up.height).toBeCloseTo(2);
  expect([up.x + up.width, up.y + up.height]).toEqual([300, 300]);
  expect(resized(box, { x: 1, y: 0 }, -900, 0, false, null, 0).box.width).toBe(12);
  expect(resized(box, { x: 1, y: 1 }, 338, 169, true, targets(margins, []), 10)).toMatchObject({ box: { width: 540, height: 270 }, guides: [{ axis: "x", at: 640 }] });
});

it("finds room beside what is there, and drops a picture whole on the slide", () => {
  const words = { x: 88, y: 72, width: 500, height: 500 };
  const place = freePlace({ width: 640, height: 480 }, margins, [words]);
  expect(place.x).toBeGreaterThanOrEqual(588 + 24);
  expect(place.x + place.width).toBeLessThanOrEqual(1280 - 88);
  expect(place.width / place.height).toBeCloseTo(4 / 3, 1);
  const none = freePlace({ width: 640, height: 480 }, margins, [{ x: 0, y: 0, width: 1280, height: 720 }]);
  expect(none.x + none.width / 2).toBe(640);
  expect(around({ width: 960, height: 480 }, { x: 0, y: 700 })).toEqual({ x: 0, y: 480, width: 480, height: 240 });
});
