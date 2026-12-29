import type { Deck } from "../deck";
import { films, hiddenSlide } from "./frame";
import { measured } from "./measure";
import type { SlideModel } from "./model";
import { pptx } from "./package";
import { playsInOffice, type Files } from "./sources";

export interface Exported { bytes: Uint8Array<ArrayBuffer>; /** Pictures that the deck names and the folder does not have. */ missing: string[]; /** How many films are only a picture there. */ still: number }

/** The deck as a PowerPoint file, with its text as text and its boxes as shapes. */
export async function toPowerPoint(deck: Deck, files: Files, progress: (slide: number) => void): Promise<Exported> {
  const slides: SlideModel[] = [];
  const missing = new Set<string>();
  let still = 0;
  for (const index of deck.slides.keys()) {
    progress(index + 1);
    slides.push(await hiddenSlide(deck, index, files, ({ slide, missing: gone }) => {
      gone.forEach((path) => missing.add(path));
      for (const media of slide.querySelectorAll("video, audio")) { const film = films.get(media); if (film && !playsInOffice(film)) still++; }
      return measured(slide, deck.slides[index]!.notes?.lines.map(({ text }) => text) ?? []);
    }));
  }
  return { bytes: await pptx(slides, deck.page.title || "Slides"), missing: [...missing], still };
}
