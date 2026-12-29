import { HEIGHT, WIDTH, type Deck } from "../deck";
import { draw } from "./frame";
import type { Files } from "./sources";

/** Lays every slide out as a page of its own and hides the app from the printer. */
const NAME = "slides-to-print";
const LAID_OUT = `@page { size: ${WIDTH}px ${HEIGHT}px; margin: 0; }
@media screen { .${NAME} { position: fixed; left: -${WIDTH * 2}px; top: 0; width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; } }
.${NAME} iframe { display: block; width: ${WIDTH}px; height: ${HEIGHT}px; border: 0; color-scheme: light; }
@media print {
  html, body { display: block !important; position: static !important; width: ${WIDTH}px !important; height: auto !important; min-height: 0 !important; max-height: none !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; background: none !important; }
  body > :not(.${NAME}) { display: none !important; }
  .${NAME} iframe { break-inside: avoid; }
  .${NAME} iframe:not(:last-of-type) { break-after: page; }
}`;

/** Resolves with the pictures that are missing when `print` is done with the pages. */
export async function printed(deck: Deck, files: Files, progress: (slide: number) => void, print: () => Promise<unknown>): Promise<string[]> {
  document.querySelector(`.${NAME}`)?.remove();
  const host = document.createElement("div");
  host.className = NAME;
  host.setAttribute("aria-hidden", "true");
  const style = document.createElement("style");
  style.textContent = LAID_OUT;
  host.append(style);
  document.body.append(host);
  const missing = new Set<string>();
  try {
    for (const index of deck.slides.keys()) {
      progress(index + 1);
      const frame = document.createElement("iframe");
      frame.tabIndex = -1;
      frame.title = `Slide ${index + 1}`;
      host.append(frame);
      for (const path of (await draw(frame, deck, index, files)).missing) missing.add(path);
    }
    await print();
  } finally {
    host.remove();
  }
  return [...missing];
}

/** The system's own print window, which can save a PDF. The name it suggests is the page's title. */
export async function printDialog(name: string) {
  const title = document.title;
  document.title = name;
  try {
    await new Promise<void>((resolve) => {
      window.addEventListener("afterprint", () => resolve(), { once: true });
      // Not every phone says when its window is gone, but then the page can be touched again.
      window.addEventListener("pointerdown", () => resolve(), { once: true });
      window.print();
    });
  } finally {
    document.title = title;
  }
}
