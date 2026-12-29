import type { Host } from "@/host";
import { handsFreeCalls, type HandsFreeCalls } from "./hands-free/calls";
import { slidesCalls, type SlidesCalls } from "./slides/calls";

/** What each add-on asks of the app. */
export interface AddonCalls {
  slides: SlidesCalls;
  handsFree: HandsFreeCalls;
}

export const addonCalls = (call: Host["call"]): AddonCalls => ({ slides: slidesCalls(call), handsFree: handsFreeCalls(call) });
