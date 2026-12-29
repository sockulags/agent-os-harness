import { node, type Node } from "./html";
import type { Pack, Part } from "./pack";
import { placeholder, tree } from "./pack";
import { kid, kids, text } from "./xml";

/** What the speaker wrote for a slide. It is in the file and never on the slide. */
export function readNotes(pack: Pack, slide: Part): Node | null {
  const part = pack.beside(slide, "notesSlide");
  const body = kids(tree(part), "sp").find((shape) => { const mark = placeholder(shape); return mark && text(mark, "type") === "body"; });
  const lines = kids(kid(body, "txBody"), "p").map((paragraph) => kids(paragraph).map((part) => part.localName === "br" ? "\n" : kid(part, "t")?.textContent ?? "").join("").replace(/\v|_x000B_/g, "\n").trimEnd());
  while (lines.length && !lines.at(-1)!.trim()) lines.pop();
  if (!lines.some((line) => line.trim())) return null;
  return node("aside", { attrs: { "data-notes": "", hidden: "" }, kids: lines.filter((line) => line.trim()).map((line) =>
    node("p", { kids: line.split("\n").flatMap((one, at) => [...at ? [node("br")] : [], one]) })) });
}
