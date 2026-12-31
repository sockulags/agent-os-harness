import type { SpeechApi } from "@/pages/listening";

/** TinyASR, except for Swedish where Referat has installed KB-Whisper, which hears it better. */
export function chatSpeech(tiny: SpeechApi, whisper: SpeechApi | undefined, alwaysTiny: () => boolean, names: () => string[]): SpeechApi {
  let engine = tiny;
  return {
    get streaming() { return engine.streaming; },
    available: async () => true,
    onHidden: tiny.onHidden,
    async start(language, words, tell) {
      const better = language === "sv" && !alwaysTiny() && await whisper?.available().catch(() => false) ? whisper : undefined;
      engine = better ?? tiny;
      // Whisper takes the names as a prompt. TinyASR would search slower for every one of them.
      await engine.start(language, better ? [...words, ...names()] : words, tell);
    },
    audio: pcm => engine.audio(pcm),
    stop: () => engine.stop(),
  };
}
