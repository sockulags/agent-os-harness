import type { ThreadView } from "../contracts/ThreadView";
import type { Trust } from "../contracts/Trust";

export const TRUST_LABEL: Record<ThreadView["meta"]["trust"], string> = { ask: "Ask me", standard: "Auto", full: "Full" };

/** The same in a few words, beside the name where there is room. */
export const TRUST_SHORT: Record<Trust, string> = { ask: "before every step", standard: "asks before risky steps", full: "never asks" };

export const TRUST_ORDER: Trust[] = ["ask", "standard", "full"];

export const TRUST: Record<ThreadView["meta"]["trust"], string> = {
  ask: "asks before each permitted command or change",
  standard: "uses the command rules in Settings → Permissions",
  full: "skips confirmations, but never runs what you refuse",
};
