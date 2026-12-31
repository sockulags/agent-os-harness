import { largeSpeech } from "../dictation/large";
import type { SpeechApi } from "../pages/listening";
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

/** `?mic` shows the microphone, as with Referat's dictation component installed. */
export const sampleSpeech: SpeechApi = {
  available: async () => new URLSearchParams(window.location.search).has("mic"),
  // `?dictate` turns on dictation in the message field, with someone talking.
  start: async (_language, _words, tell) => { if (new URLSearchParams(window.location.search).has("dictate")) void talk(tell); },
  audio: async () => undefined,
  stop: async () => {
    turn++;
    setTimeout(() => hearing?.({ kind: "stopped" }), 300);
  },
  onHidden: () => () => undefined,
};

let installed = false;

export const sampleLargeSpeech = largeSpeech(async () => installed ? "installed" : "missing", async tell => {
  for (let percent = 0; percent < 100; percent += 4) {
    tell(percent < 48 ? { kind: "engine", percent: percent * 2 } : percent < 52 ? { kind: "unpacking" } : { kind: "model", percent: (percent - 50) * 2 });
    await new Promise(done => setTimeout(done, 400));
  }
  installed = true;
});
