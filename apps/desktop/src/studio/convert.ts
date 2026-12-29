import { slide, titleOf, type Content, type Kind, type Slide } from "./model";

function plain(text: string) {
  return text.replace(/^[-*+]\s+/gm, "• ").replace(/\*\*(.+?)\*\*/g, "$1").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
}

// Use headings outside code fences as slide boundaries. Long paragraphs stay in notes.
export function convert(source: Content, kind: Kind): Content {
  if (source.kind === kind) return source;
  const title = titleOf(source);
  if (kind !== "slides") {
    const body = source.kind !== "slides" ? source.body : source.slides.map((s, i) =>
      [s.title && (i ? "## " : "# ") + s.title, s.body, s.notes].filter(Boolean).join("\n\n")).join("\n\n");
    return { kind, title, body };
  }
  if (source.kind === "slides") return source;
  const slides: Slide[] = [];
  let section = "";
  let lines: string[] = [];
  const finish = () => {
    const text = lines.join("\n").trim();
    if (!text && !section) return;
    const item = slide(slides.length ? "Content" : "Cover");
    item.title = plain(section || source.title || (slides.length ? "" : title));
    const concise = text.length <= (slides.length ? 280 : 115) && lines.filter(l => l.trim()).length <= 6;
    item.body = plain(concise ? text : text.split(/[.!?]\s|\n/)[0]!.slice(0, 100) + "…");
    if (!concise) item.notes = text;
    slides.push(item);
    lines = [];
  };
  let fence = "";
  for (const line of source.body.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker && !fence) fence = marker;
    else if (marker?.startsWith(fence) && line.trim() === marker) fence = "";
    const heading = !fence && /^#{1,6}\s+(.+)/.exec(line);
    if (heading) {
      finish();
      section = heading[1]!;
    } else lines.push(line);
  }
  finish();
  return { kind, title, theme: "Ocean", slides: slides.length ? slides : [slide("Cover")] };
}
