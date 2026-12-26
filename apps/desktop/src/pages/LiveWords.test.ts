import { expect, it } from "vitest";

import { settled } from "./LiveWords";

it("holds a table back until its second row makes it one", () => {
  expect(settled("Here:\n\n| Name | Size |")).toBe("Here:");
  expect(settled("Here:\n\n| Name | Size |\n| --- |")).not.toContain("| --- |");
  const whole = "Here:\n\n| Name | Size |\n| --- | --- |\n| a | 1 |\n";
  expect(settled(whole)).toBe(whole);
  expect(settled("Plain words")).toBe("Plain words");
});
