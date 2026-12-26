import type { ThreadView } from "../contracts/ThreadView";
import type { Trust } from "../contracts/Trust";

export const TRUST_LABEL: Record<ThreadView["meta"]["trust"], string> = { ask: "Ask me", standard: "Auto", full: "Full" };

/** The same in a few words, beside the name where there is room. */
export const TRUST_SHORT: Record<Trust, string> = { ask: "asks before every step", standard: "asks before risky steps", full: "never asks" };

export const TRUST_ORDER: Trust[] = ["ask", "standard", "full"];

export const TRUST: Record<ThreadView["meta"]["trust"], string> = {
  ask: "Asks before every step",
  standard: "Asks before risky steps. You choose which under Settings → Permissions.",
  full: "Never asks. What you refuse is still never run.",
};
