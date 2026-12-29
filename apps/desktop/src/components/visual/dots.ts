import { observeTheme } from "../visual-theme";

const FEWEST = 10, MOST = 4000, EDGE = 12;

/** One dot for each when they can be counted, else a solid bar. Both to the same scale, from the right. */
export function drawAmount(canvas: HTMLCanvasElement, amount: number, largest: number, whole: boolean) {
  const { clientWidth: width, clientHeight: height } = canvas;
  const ink = canvas.getContext("2d");
  if (!ink || !width || !height) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  ink.scale(ratio, ratio);
  ink.fillStyle = getComputedStyle(canvas).color;
  if (!whole || largest < FEWEST || largest > MOST) {
    const long = amount / largest * (width - 2 * EDGE), high = height * 0.4;
    ink.beginPath();
    ink.roundRect(width - EDGE - long, (height - high) / 2, long, high, Math.min(8, long / 2));
    ink.fill();
    return;
  }
  let step = Math.min(24, Math.sqrt((width - 2 * EDGE) * (height - 16) / largest));
  const rows = () => Math.max(1, Math.floor((height - 16) / step));
  while (Math.ceil(largest / rows()) * step > width - 16) step *= 0.99;
  const tall = rows(), top = (height - (tall - 1) * step) / 2;
  ink.beginPath();
  for (let i = 0; i < amount; i++) {
    const x = width - EDGE - Math.floor(i / tall) * step, y = top + (i % tall) * step;
    ink.moveTo(x + step * 0.3, y);
    ink.arc(x, y, step * 0.3, 0, 7);
  }
  ink.fill();
}

/** Draws now, and again when the width or the theme changes. */
export function keepDrawn(element: HTMLElement, draw: () => void): () => void {
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(draw);
  observer?.observe(element);
  const stop = observeTheme(draw);
  draw();
  return () => { observer?.disconnect(); stop(); };
}
