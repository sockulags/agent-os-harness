import type { Deck } from "../deck";
import { hiddenSlide } from "./frame";
import { measured } from "./measure";
import type { SlideModel } from "./model";
import { pptx } from "./package";

export interface Exported { bytes: Uint8Array<ArrayBuffer>; /** Pictures that the deck names and the folder does not have. */ missing: string[] }

/** The deck as a PowerPoint file, with its text as text and its boxes as shapes. */
export async function toPowerPoint(deck: Deck, picture: (path: string) => Promise<string>, progress: (slide: number) => void): Promise<Exported> {
  const slides: SlideModel[] = [];
  const missing = new Set<string>();
  for (const index of deck.slides.keys()) {
    progress(index + 1);
    slides.push(await hiddenSlide(deck, index, picture, ({ slide, missing: gone }) => {
      gone.forEach((path) => missing.add(path));
      return measured(slide);
    }));
  }
  return { bytes: await pptx(slides, deck.page.title || "Slides"), missing: [...missing] };
}

export function base64(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}
