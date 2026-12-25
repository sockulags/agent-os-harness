import { afterEach, expect, it, vi } from "vitest";

import { sends } from "./touch";

afterEach(() => vi.unstubAllGlobals());

it("sends with Enter at a keyboard and makes a new line on a phone", () => {
  const key = (more = {}) => ({ key: "Enter", shiftKey: false, ctrlKey: false, metaKey: false, nativeEvent: { isComposing: false }, ...more });
  expect(sends(key())).toBe(true);
  expect(sends(key({ shiftKey: true }))).toBe(false);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  expect(sends(key())).toBe(false);
  expect(sends(key({ metaKey: true }))).toBe(true);
});
