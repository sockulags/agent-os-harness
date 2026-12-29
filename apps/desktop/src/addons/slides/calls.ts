import type { SlideStyle } from "@/contracts/SlideStyle";
import type { Host } from "@/host";

/** What slides ask of the app, beside what every file does. */
export const slidesCalls = (call: Host["call"]) => ({
  /** A PowerPoint file in the thread's folder, as base64. */
  presentation: (id: string, path: string) => call<string>("thread_presentation", { id, path }),
  /** Puts a new slides file in the folder. Fails when one with that name is there. */
  create: (id: string, path: string, text: string) => call<string>("create_thread_slides", { id, path, text }),
  /** The looks that the user saved for slides, in all projects. */
  styles: () => call<SlideStyle[]>("slide_styles"),
  /** Saves the look of a slides file under a name. Answers with the style that had the name before. */
  saveStyle: (id: string, path: string, name: string, replace: boolean) => call<string | null>("save_slide_style", { id, path, name, replace }),
  /** Without a text the style goes away. Answers with the one before. */
  setStyle: (name: string, text: string | null) => call<string | null>("set_slide_style", { name, text }),
  renameStyle: (name: string, to: string) => call<void>("rename_slide_style", { name, to }),
});

export type SlidesCalls = ReturnType<typeof slidesCalls>;
