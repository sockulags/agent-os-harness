import type { Host } from "@/host";
import { slidesCalls, type SlidesCalls } from "./slides/calls";

/** What each add-on asks of the app. */
export interface AddonCalls {
  slides: SlidesCalls;
}

export const addonCalls = (call: Host["call"]): AddonCalls => ({ slides: slidesCalls(call) });
