import { TYPE, type LaidNode, type Layout, type Measure, type Point, type Style } from "./diagram-layout";

// Editorial look: hairline boxes, no shadows, one accent colour used sparingly, labels on a
// knocked-out background so no line runs through words. Colours come from the app's tokens,
// which svgImage sets on the root, so the drawing follows the light and dark themes.

export const FONT = `"Outfit Variable", "Segoe UI Variable", "Segoe UI", system-ui, sans-serif`;

export function canvasMeasure(): Measure {
  const ctx = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  return (text, style) => {
    const type = TYPE[style];
    if (!ctx) return text.length * type.size * 0.56;
    ctx.font = `${type.weight} ${type.size}px ${FONT}`;
    // A little slack for the drawing's own text rendering.
    return ctx.measureText(text).width * 1.04;
  };
}

/** Wait for the app's typeface so measured widths match the drawn text. */
export async function fontsReady() {
  const fonts = typeof document === "undefined" ? undefined : document.fonts;
  if (!fonts?.load) return;
  await Promise.all([400, 500, 600, 650].map((weight) => fonts.load(`${weight} 14px "Outfit Variable"`).catch(() => [])));
}

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const n = (value: number) => String(Math.round(value * 10) / 10);

function lines(texts: string[], x: number, y: number, style: Style, className: string, anchor = "start") {
  const { line } = TYPE[style];
  return texts.map((text, at) => `<text class="${className}" x="${n(x)}" y="${n(y + at * line + line * 0.72)}" text-anchor="${anchor}">${escape(text)}</text>`).join("");
}

function path(points: Point[]) {
  // Soft corners: a short quadratic curve at each bend.
  const first = points[0]!;
  let d = `M${n(first.x)} ${n(first.y)}`;
  for (let i = 1; i < points.length; i++) {
    const p = points[i]!;
    const next = points[i + 1];
    if (!next) {
      d += ` L${n(p.x)} ${n(p.y)}`;
      break;
    }
    const prev = points[i - 1]!;
    const r = Math.min(8, Math.hypot(p.x - prev.x, p.y - prev.y) / 2, Math.hypot(next.x - p.x, next.y - p.y) / 2);
    const ax = p.x + Math.sign(prev.x - p.x) * r;
    const ay = p.y + Math.sign(prev.y - p.y) * r;
    const bx = p.x + Math.sign(next.x - p.x) * r;
    const by = p.y + Math.sign(next.y - p.y) * r;
    d += ` L${n(ax)} ${n(ay)} Q${n(p.x)} ${n(p.y)} ${n(bx)} ${n(by)}`;
  }
  return d;
}

function shape(node: LaidNode) {
  const { x, y, w, h } = node;
  const cls = node.accent ? "box accent" : node.kind === "external" ? "box external" : "box";
  if (node.kind === "terminal") return `<rect class="${cls}" x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(Math.min(h / 2, 22))}"/>`;
  if (node.kind === "decision") {
    const c = Math.min(14, h / 2);
    return `<path class="${cls}" d="M${n(x + c)} ${n(y)} H${n(x + w - c)} L${n(x + w)} ${n(y + h / 2)} L${n(x + w - c)} ${n(y + h)} H${n(x + c)} L${n(x)} ${n(y + h / 2)} Z"/>`;
  }
  if (node.kind === "store") {
    const e = 6;
    return `<path class="${cls}" d="M${n(x)} ${n(y + e)} A${n(w / 2)} ${e} 0 0 1 ${n(x + w)} ${n(y + e)} V${n(y + h - e)} A${n(w / 2)} ${e} 0 0 1 ${n(x)} ${n(y + h - e)} Z"/>`
      + `<path class="rim" d="M${n(x)} ${n(y + e)} A${n(w / 2)} ${e} 0 0 0 ${n(x + w)} ${n(y + e)}"/>`;
  }
  return `<rect class="${cls}" x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="8"/>`;
}

export function diagramSvg(layout: Layout, meta: { title: string; description?: string; font?: string }) {
  const parts: string[] = [];
  for (const band of layout.bands) {
    if (band.framed) parts.push(`<rect class="band" x="${n(band.x)}" y="${n(band.y)}" width="${n(band.w)}" height="${n(band.h)}" rx="12"/>`);
  }
  for (const edge of layout.edges) {
    parts.push(`<path class="edge${edge.dashed ? " dashed" : ""}${edge.accent ? " hot" : ""}" d="${path(edge.points)}" marker-end="url(#${edge.accent ? "hot" : "arrow"})"/>`);
  }
  for (const band of layout.bands) {
    if (!band.label.length) continue;
    const x = band.x + band.labelX;
    const y = band.y + 14;
    if (band.side) parts.push(`<rect class="stripe" x="${n(band.x)}" y="${n(band.y + 14)}" width="3" height="${n(band.h - 28)}" rx="1.5"/>`);
    parts.push(lines(band.label, x, y, "band", "band-label"));
    if (band.note.length) parts.push(lines(band.note, x, y + band.label.length * TYPE.band.line + 4, "bandNote", "band-note"));
  }
  for (const node of layout.nodes) {
    parts.push(shape(node));
    const tx = node.x + (node.kind === "decision" ? 20 : 14);
    const textHeight = node.label.length * TYPE.label.line + (node.note.length ? 3 + node.note.length * TYPE.note.line : 0);
    // Text sits at the top of a stretched card, like a heading, rather than floating mid-box.
    const ty = node.y + Math.min(11, (node.h - textHeight) / 2) + (node.kind === "store" ? 4 : 0);
    parts.push(lines(node.label, tx, ty, "label", "label"));
    if (node.note.length) parts.push(lines(node.note, tx, ty + node.label.length * TYPE.label.line + 3, "note", "note"));
  }
  for (const edge of layout.edges) {
    if (!edge.label) continue;
    const { x, y, lines: words, w } = edge.label;
    parts.push(`<rect class="knock" x="${n(x - 4)}" y="${n(y - 1)}" width="${n(w + 8)}" height="${n(words.length * TYPE.edge.line + 2)}" rx="3"/>`);
    parts.push(lines(words, x, y, "edge", "edge-label"));
  }
  const font = meta.font ? `@font-face{font-family:"Outfit Variable";font-weight:100 900;src:url(${meta.font}) format("woff2")}` : "";
  const style = `${font}
text{font-family:${FONT};fill:var(--foreground)}
.label{font-size:${TYPE.label.size}px;font-weight:${TYPE.label.weight}}
.note{font-size:${TYPE.note.size}px;fill:var(--muted-foreground)}
.edge-label{font-size:${TYPE.edge.size}px;font-weight:${TYPE.edge.weight};fill:var(--muted-foreground)}
.band-label,.band-note{paint-order:stroke;stroke:var(--background);stroke-width:3px;stroke-linejoin:round}
.band-label{font-size:${TYPE.band.size}px;font-weight:${TYPE.band.weight};letter-spacing:.01em}
.band-note{font-size:${TYPE.bandNote.size}px;fill:var(--muted-foreground)}
.band{fill:color-mix(in oklab,var(--foreground) 3%,transparent);stroke:color-mix(in oklab,var(--foreground) 10%,transparent);stroke-width:1}
.stripe{fill:var(--primary)}
.box{fill:color-mix(in oklab,var(--background) 82%,var(--foreground) 4%);stroke:color-mix(in oklab,var(--foreground) 26%,transparent);stroke-width:1.2}
.box.external{stroke-dasharray:5 4}
.box.accent{fill:color-mix(in oklab,var(--primary) 14%,var(--background));stroke:var(--primary);stroke-width:1.6}
.rim{fill:none;stroke:color-mix(in oklab,var(--foreground) 26%,transparent);stroke-width:1.2}
.edge{fill:none;stroke:color-mix(in oklab,var(--foreground) 48%,transparent);stroke-width:1.4}
.edge.dashed{stroke-dasharray:5 4}
.edge.hot{stroke:var(--primary)}
.knock{fill:var(--background)}
.tip{fill:color-mix(in oklab,var(--foreground) 48%,transparent)}
.tip.hot{fill:var(--primary)}`;
  const marker = (id: string, cls: string) => `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path class="${cls}" d="M1 1.5 L9 5 L1 8.5 Z"/></marker>`;
  const width = Math.ceil(layout.width);
  const height = Math.ceil(layout.height);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(layout.x)} ${n(layout.y)} ${width} ${height}" width="${width}" height="${height}" role="img">`
    + `<title>${escape(meta.title)}</title>${meta.description ? `<desc>${escape(meta.description)}</desc>` : ""}`
    + `<style>${style}</style><defs>${marker("arrow", "tip")}${marker("hot", "tip hot")}</defs>`
    + parts.join("") + `</svg>`;
}
