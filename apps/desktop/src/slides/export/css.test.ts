import { expect, it } from "vitest";

import { gradientOf } from "./css";
import { emu } from "./shapes";

it("leaves a gradient whose middle it cannot place to a picture", () => {
  const size = { w: 1280, h: 720 };
  const read = (at: string) => gradientOf(`radial-gradient(circle at ${at}, rgb(255, 0, 0), rgb(0, 0, 255))`, size);
  expect(read("25% 50%")).toMatchObject({ kind: "radial", x: 0.25, y: 0.5 });
  expect(read("right 40px top 20px")).toBeNull();
  expect(read("calc(100% - 200px) 30%")).toBeNull();
  expect(() => emu(NaN)).toThrow();
});
