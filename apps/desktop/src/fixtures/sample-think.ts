import type { Api } from "../api";
import type { SpeechEvent } from "../contracts/SpeechEvent";

const SAID = ["Kan du kolla varför bilden hoppar när jag öppnar en tråd i mobilen?", "Det händer bara första gången, så det kan vara höjden som räknas ut för sent.", "Lägg till ett test också."];
let hearing: ((event: SpeechEvent) => void) | null = null;
let turn = 0;

/** Says the sample sentences, a few words at a time as the engine reports them. */
async function talk(tell: (event: SpeechEvent) => void) {
  hearing = tell;
  const mine = ++turn;
  const on = () => mine === turn;
  const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
  tell({ kind: "loading" });
  await wait(700);
  tell({ kind: "ready" });
  for (const sentence of SAID) {
    await wait(600);
    if (!on()) return;
    tell({ kind: "voice", on: true });
    const words = sentence.split(" ");
    for (let count = 2; count < words.length; count += 3) {
      await wait(800);
      if (!on()) return;
      tell({ kind: "partial", text: words.slice(0, count).join(" ") });
    }
    await wait(500);
    if (!on()) return;
    tell({ kind: "voice", on: false });
    await wait(200);
    if (on()) tell({ kind: "sentence", text: sentence });
  }
}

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
    // `?dictate` turns on dictation in the message field, with someone talking.
    start: async (_language, _words, tell) => { if (new URLSearchParams(window.location.search).has("dictate")) void talk(tell); },
    audio: async () => undefined,
    stop: async () => {
      turn++;
      setTimeout(() => hearing?.({ kind: "stopped" }), 300);
    },
    onHidden: () => () => undefined,
  },
};
