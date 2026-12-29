import type { ThinkContext } from "@/contracts/ThinkContext";
import type { ThinkReply } from "@/contracts/ThinkReply";
import type { Host } from "@/host";

/** What Hands-free asks of the app. */
export const handsFreeCalls = (call: Host["call"]) => ({
  /** Tells the listening model what the user said. */
  hear: (text: string, context: ThinkContext) => call<ThinkReply>("think_aloud", { text, context }),
  /** Starts the conversation with it over. */
  forget: () => call<void>("forget_thoughts"),
});

export type HandsFreeCalls = ReturnType<typeof handsFreeCalls>;
