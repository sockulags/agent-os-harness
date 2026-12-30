import type { HandsFreeCalls } from "../addons/hands-free/calls";

/** Stands in for the model in the browser preview. */
export const sampleHandsFree: HandsFreeCalls = {
  hear: async (text, context) => {
    await new Promise(done => setTimeout(done, 700));
    const words = text.toLowerCase();
    if (words.includes("väntar")) return { notes: [], actions: [{ do: "waiting" }], reply: "" };
    if (words.startsWith("kolla")) return { notes: [], actions: [{ do: "search", words: "checkout" }], reply: "" };
    if (words.startsWith("be den")) return { notes: [], actions: [{ do: "draft", thread: context.open, folder: null, text }], reply: "" };
    if (words.startsWith("starta")) return { notes: [], actions: [{ do: "draft", thread: null, folder: context.folders[0] ?? null, text }], reply: "" };
    return { notes: [text], actions: [], reply: "" };
  },
  forget: async () => undefined,
};
