import { Channel, invoke } from "@tauri-apps/api/core";
import type { LargeSpeech } from "@/contracts/LargeSpeech";
import type { LargeSpeechStep } from "@/contracts/LargeSpeechStep";
import type { SpeechEvent } from "@/contracts/SpeechEvent";
import type { SpeechApi } from "@/pages/listening";
import { largeSpeech } from "./large";

/** One microphone. A late stop or packet must never reach the next recording. */
export function tinySpeech(onHidden: SpeechApi["onHidden"]): SpeechApi {
  let recording: string | null = null;
  let ready = false;
  return {
    streaming: true,
    onHidden,
    available: async () => true,
    async start(language, words, tell, engine = "tinyAsr") {
      if (recording) throw new Error("Another message is already using dictation.");
      const id = crypto.randomUUID();
      const onEvent = new Channel<SpeechEvent>();
      onEvent.onmessage = event => {
        if (recording !== id) return;
        if (event.kind === "failed" || event.kind === "stopped") recording = null;
        if (event.kind === "ready") ready = true;
        tell(event);
      };
      recording = id;
      ready = false;
      try {
        await invoke<void>("dictation_start", { id, language, engine, words, onEvent });
      } catch (failure) {
        if (recording === id) recording = null;
        throw failure;
      }
    },
    async audio(pcm) {
      if (recording && ready) await invoke<void>("dictation_audio", new Uint8Array(pcm), { headers: { recording } });
    },
    async stop() {
      if (!recording) return;
      const id = recording;
      ready = false;
      try {
        await invoke<void>("dictation_stop", { id });
      } catch (failure) {
        if (recording === id) recording = null;
        throw failure;
      }
    },
  };
}

export const installedSpeech = largeSpeech(() => invoke<LargeSpeech>("large_speech"), listener => {
  const onStep = new Channel<LargeSpeechStep>();
  onStep.onmessage = listener;
  return invoke<void>("install_large_speech", { onStep });
});
