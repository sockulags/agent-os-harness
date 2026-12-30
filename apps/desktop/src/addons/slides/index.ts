import { lazy } from "react";
import { IconPresentation } from "@tabler/icons-react";

import type { Addon } from "../addon";

/** The code loads with the first presentation. */
export const slides: Addon = {
  id: "slides",
  name: "Slides",
  about: "Make presentations with an agent, edit and present them beside the conversation, and open and export PowerPoint files.",
  Icon: IconPresentation,
  file: { shows: (path) => /\.slides\.html?$/i.test(path), File: lazy(() => import("./SlidesFile")) },
  opener: { opens: (path) => /\.pptx$/i.test(path), Open: lazy(() => import("./ImportSlides")) },
};
