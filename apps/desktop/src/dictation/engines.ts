import type { SwedishEngine } from "@/contracts/SwedishEngine";
import type { LargeSpeechApi } from "./large";
import type { SpeechApi } from "@/pages/listening";

/** Squad's own worker, unless the user wants Swedish from KB-Whisper large and all of it is installed. */
export function chatSpeech(own: SpeechApi, shared: SpeechApi | undefined, large: Pick<LargeSpeechApi, "check"> | undefined, swedish: () => SwedishEngine, names: () => string[]): SpeechApi {
  const ready = async () => await large?.check().catch(() => "missing") !== "missing" && await shared?.available().catch(() => false);
  let engine = own;
  return {
    get streaming() { return engine.streaming; },
    available: async () => true,
    onHidden: own.onHidden,
    async start(language, words, tell) {
      const wanted = language === "sv" ? swedish() : "tinyAsr";
      const installed = wanted === "kbWhisperLarge" && await ready() ? shared : undefined;
      engine = installed ?? own;
      // Whisper takes the names as a prompt. TinyASR would search slower for every one of them.
      if (installed) await installed.start(language, [...words, ...names()], tell);
      else await own.start(language, words, tell, wanted === "kbWhisperSmall" ? wanted : "tinyAsr");
    },
    audio: pcm => engine.audio(pcm),
    stop: () => engine.stop(),
  };
}
