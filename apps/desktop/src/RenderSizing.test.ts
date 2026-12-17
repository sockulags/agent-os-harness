import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import bridge from "../src-tauri/src/render-bridge.js?raw";

it("fits wide content once, then restores full-size text when the chat has room", () => {
  const parent = { postMessage() {} };
  const handlers: Record<string, ((event: unknown) => void)[]> = {};
  const root = { style: {}, clientWidth: 0, scrollWidth: 0 };
  const style = { zoom: "" };
  const body = {
    style,
    get scrollWidth() {
      // The body sees CSS pixels before zoom. The viewport sees the rendered width.
      return Math.max(600, Math.round(root.clientWidth / Number(style.zoom || 1)));
    },
  };
  runInNewContext(bridge, {
    parent,
    console: { error() {} },
    document: {
      currentScript: { hasAttribute: () => true },
      addEventListener() {},
      documentElement: root,
      body,
    },
    addEventListener(type: string, handler: (event: unknown) => void) {
      (handlers[type] ??= []).push(handler);
    },
  });
  const fit = (width: number, inline = true) => {
    root.clientWidth = root.scrollWidth = width;
    for (const handle of handlers.message!) handle({ source: parent, data: { type: "mode", inline } });
    return Number(style.zoom || 1);
  };
  expect(fit(0)).toBe(1);
  expect(fit(450)).toBe(0.75);
  expect(fit(450)).toBe(0.75);
  expect(fit(750)).toBe(1);
  expect(fit(240)).toBe(0.5);
  expect(fit(240, false)).toBe(1);
});
