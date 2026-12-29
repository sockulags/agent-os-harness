import type { SlideStyles } from "@/contracts/SlideStyles";
import type { Host } from "@/host";

export const styleCalls = (call: Host["call"]) => ({
  styles: (id: string) => call<SlideStyles>("slide_styles", { id }),
  setStyle: (id: string, everywhere: boolean, text: string | null) => call<string | null>("set_slide_style", { id, everywhere, text }),
});
