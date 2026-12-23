import type { Api } from "../api";

/** Stands in for the model in the browser preview. */
export const sampleThink: Pick<Api, "thinkAloud" | "forgetThoughts" | "speech"> = {
  thinkAloud: async (text, context) => {
    await new Promise(done => setTimeout(done, 700));
    const words = text.toLowerCase();
    if (words.includes("väntar")) return { notes: [], actions: [{ do: "waiting" }], reply: "" };
    if (words.startsWith("kolla")) return { notes: [], actions: [{ do: "search", words: "checkout" }], reply: "" };
    if (words.startsWith("be den")) return { notes: [], actions: [{ do: "draft", thread: context.open, text }], reply: "Utkastet är klart." };
    if (words.startsWith("starta")) return { notes: [], actions: [{ do: "draft", thread: null, text }], reply: "Utkastet är klart." };
    return { notes: [text], actions: [], reply: "" };
  },
  forgetThoughts: async () => undefined,
  // `?mic` shows the microphone, as with Referat's dictation component installed.
  speech: {
    available: async () => new URLSearchParams(window.location.search).has("mic"),
    start: async () => undefined, audio: async () => undefined, stop: async () => undefined, onHidden: () => () => undefined,
  },
};
