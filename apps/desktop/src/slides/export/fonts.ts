/** Names the fonts that the browser really drew with, since PowerPoint knows none of the general names. */
const GENERAL = /^(system-ui|-apple-system|blinkmacsystemfont|ui-sans-serif|ui-serif|ui-monospace|ui-rounded|sans-serif|serif|monospace|cursive|fantasy|math|emoji)$/i;
const LIKELY = ["Segoe UI", "Arial", "Times New Roman", "Consolas", "Courier New", "Helvetica Neue", "Helvetica", "Times", "Menlo", "Courier", "Inter", "Roboto", "Noto Sans", "DejaVu Sans", "DejaVu Serif", "DejaVu Sans Mono", "Liberation Sans", "Liberation Serif", "Liberation Mono"];
const WORDS = "Hamburgefonstiv 0123456789 WMQil@";

export interface Metrics { name: string; ascent: number; descent: number; /** The line height the font asks for itself. */ height: number }

export class Fonts {
  private pen: CanvasRenderingContext2D | null;
  private found = new Map<string, Metrics>();

  constructor(private page: Document) {
    this.pen = page.createElement("canvas").getContext("2d");
  }

  private width(font: string) {
    if (!this.pen) return 0;
    this.pen.font = `100px ${font}`;
    return this.pen.measureText(WORDS).width;
  }

  /** A name nobody has falls back to what follows it, so a real one differs from at least one of the two. */
  private has(name: string) {
    const quoted = JSON.stringify(name);
    return this.width(`${quoted}, monospace`) !== this.width("monospace") || this.width(`${quoted}, serif`) !== this.width("serif");
  }

  private nameOf(families: string) {
    for (const family of families.split(",").map((one) => one.trim().replace(/^["']|["']$/g, ""))) {
      if (!GENERAL.test(family)) {
        if (this.has(family)) return family;
        continue;
      }
      const width = this.width(family);
      const same = LIKELY.find((name) => this.has(name) && Math.abs(this.width(JSON.stringify(name)) - width) < 0.01);
      if (same) return same;
      if (/mono/i.test(family)) return "Consolas";
      if (/^(ui-)?serif$/i.test(family)) return "Times New Roman";
      return /Mac|iPhone|iPad/.test(navigator.userAgent) ? "Helvetica Neue" : "Segoe UI";
    }
    return "Arial";
  }

  /** The font of a style, with its measures for a size of one. */
  of(style: CSSStyleDeclaration): Metrics {
    const key = `${style.fontStyle} ${style.fontWeight} ${style.fontFamily}`;
    const before = this.found.get(key);
    if (before) return before;
    const probe = this.page.createElement("span");
    probe.textContent = "Hg";
    probe.style.cssText = `all: initial; position: absolute; font: ${style.fontStyle} ${style.fontWeight} 100px/normal ${style.fontFamily}`;
    this.page.body.append(probe);
    const height = probe.getBoundingClientRect().height / 100 || 1.2;
    probe.remove();
    let [ascent, descent] = [height * 0.8, height * 0.2];
    if (this.pen) {
      this.pen.font = `${style.fontStyle} ${style.fontWeight} 100px ${style.fontFamily}`;
      const measured = this.pen.measureText("Hg");
      [ascent, descent] = [measured.fontBoundingBoxAscent / 100, measured.fontBoundingBoxDescent / 100];
    }
    let name = this.nameOf(style.fontFamily);
    const weight = Number(style.fontWeight);
    // Windows keeps the weights between as fonts of their own.
    if (name === "Segoe UI" && weight === 600) name = "Segoe UI Semibold";
    if (name === "Segoe UI" && weight < 400) name = "Segoe UI Light";
    const found = { name, ascent, descent, height };
    this.found.set(key, found);
    return found;
  }

  bold(style: CSSStyleDeclaration) {
    return Number(style.fontWeight) >= 600 && this.of(style).name !== "Segoe UI Semibold";
  }

  measure(text: string, style: CSSStyleDeclaration) {
    if (!this.pen) return 0;
    this.pen.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return this.pen.measureText(text).width;
  }
}
