import PptxGenJS from "pptxgenjs";
import { type Deck, titleOf } from "./model";
import { design, numberLabel } from "./slideDesign";

async function background(art: string) {
  const image = new Image();
  image.src = art;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 1600;
  canvas.height = 900;
  canvas.getContext("2d")!.drawImage(image, 0, 0);
  return canvas.toDataURL("image/png");
}

export async function presentation(deck: Deck & { title: string }) {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.title = titleOf(deck);
  pptx.author = "Squad";
  const images = new Map<string, string>();
  for (const [index, item] of deck.slides.entries()) {
    const slide = pptx.addSlide();
    const style = design(deck.theme, item);
    if (!images.has(style.art)) images.set(style.art, await background(style.art));
    slide.background = { data: images.get(style.art)! };
    const common = {
      x: .75, w: style.width / 7.5, color: style.color.slice(1), fontFace: "Aptos",
      margin: 0, fit: "shrink" as const, paraSpaceAfter: 0,
    };
    slide.addText(numberLabel(index, deck.slides.length), { ...common, y: .52, h: .4, fontSize: 17 });
    slide.addText(item.title, {
      ...common, y: 1.05, h: item.layout === "Content" ? 1.3 : 3.1,
      fontSize: style.titleSize * 8, bold: true, valign: "bottom",
    });
    slide.addText(item.body, {
      ...common, y: item.layout === "Content" ? 2.65 : 4.45, h: item.layout === "Content" ? 3.65 : 1.6,
      fontSize: style.bodySize * 8, valign: "top",
    });
    if (item.notes) slide.addNotes(item.notes);
  }
  return await pptx.write({ outputType: "blob", compression: true }) as Blob;
}
