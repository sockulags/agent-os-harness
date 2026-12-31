import type { DictationLanguage } from "@/contracts/DictationLanguage";
import type { SpeechEvent } from "@/contracts/SpeechEvent";
import { loadEngine } from "./engine";
import { model } from "./models";

type Input = { language: DictationLanguage; words: string[] } | ArrayBuffer | "stop";
const send = (event: SpeechEvent) => self.postMessage(event);
let engine: Awaited<ReturnType<typeof loadEngine>> | undefined;

// The host waits for ready before opening the microphone and for stopped
// before reusing this worker. Cancelling during loading terminates the worker.
self.onmessage = async ({ data }: MessageEvent<Input>) => {
  try {
    if (data === "stop") {
      engine!.finish();
      send({ kind: "stopped" });
    } else if (data instanceof ArrayBuffer) {
      engine!.push(data);
      self.postMessage("processed");
    } else {
      if (!engine) {
        const [binary, asr, vad] = await Promise.all([
          fetch("/tinyasr/stream.wasm").then(response => response.arrayBuffer()), model(data.language), model("vad"),
        ]);
        engine = await loadEngine(binary, asr, vad, send);
      }
      engine.start(data.language, data.words);
      send({ kind: "ready" });
    }
  } catch {
    send({ kind: "failed", message: engine ? "Dictation stopped unexpectedly. Check the message before sending." :
      "Could not load TinyASR. Check your connection for the first download and try again." });
  }
};
