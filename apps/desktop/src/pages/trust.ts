import type { ThreadView } from "../contracts/ThreadView";
import type { Trust } from "../contracts/Trust";

export const TRUST_LABEL: Record<ThreadView["meta"]["trust"], string> = { ask: "Ask me", standard: "Auto", full: "Full" };

export const TRUST_ORDER: Trust[] = ["ask", "standard", "full"];

export const TRUST: Record<ThreadView["meta"]["trust"], string> = {
  ask: "asks before each command or change",
  standard: "runs on its own; asks only before merge, deploy, force-push, deleting data or sending messages",
  full: "asks nothing",
};
