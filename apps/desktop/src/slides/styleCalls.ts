import type { SlideStyle } from "@/contracts/SlideStyle";
import type { Host } from "@/host";

export const styleCalls = (call: Host["call"]) => ({
  styles: () => call<SlideStyle[]>("slide_styles"),
  saveStyle: (id: string, path: string, name: string, replace: boolean) => call<string | null>("save_slide_style", { id, path, name, replace }),
  setStyle: (name: string, text: string | null) => call<string | null>("set_slide_style", { name, text }),
  renameStyle: (name: string, to: string) => call<void>("rename_slide_style", { name, to }),
});
