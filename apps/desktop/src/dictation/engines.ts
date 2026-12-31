import type { SpeechApi } from "@/pages/listening";

/** TinyASR. The user can choose KB-Whisper for Swedish where Referat has installed it. */
export function chatSpeech(tiny: SpeechApi, whisper: SpeechApi | undefined, kbWhisper: () => boolean, names: () => string[]): SpeechApi {
  let engine = tiny;
  return {
    get streaming() { return engine.streaming; },
    available: async () => true,
    onHidden: tiny.onHidden,
    async start(language, words, tell) {
      const better = language === "sv" && kbWhisper() && await whisper?.available().catch(() => false) ? whisper : undefined;
      engine = better ?? tiny;
      // Whisper takes the names as a prompt. TinyASR would search slower for every one of them.
      await engine.start(language, better ? [...words, ...names()] : words, tell);
    },
    audio: pcm => engine.audio(pcm),
    stop: () => engine.stop(),
  };
}
