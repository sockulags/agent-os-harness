import type { SwedishEngine } from "@/contracts/SwedishEngine";
import type { SpeechApi } from "@/pages/listening";

/** Squad's own worker, unless the user wants Swedish from the engine Referat has installed. */
export function chatSpeech(own: SpeechApi, referat: SpeechApi | undefined, swedish: () => SwedishEngine, names: () => string[]): SpeechApi {
  let engine = own;
  return {
    get streaming() { return engine.streaming; },
    available: async () => true,
    onHidden: own.onHidden,
    async start(language, words, tell) {
      const wanted = language === "sv" ? swedish() : "tinyAsr";
      const installed = wanted === "referat" && await referat?.available().catch(() => false) ? referat : undefined;
      engine = installed ?? own;
      // Whisper takes the names as a prompt. TinyASR would search slower for every one of them.
      if (installed) await installed.start(language, [...words, ...names()], tell);
      else await own.start(language, words, tell, wanted === "kbWhisperSmall" ? wanted : "tinyAsr");
    },
    audio: pcm => engine.audio(pcm),
    stop: () => engine.stop(),
  };
}
