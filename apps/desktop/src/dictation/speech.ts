import type { SpeechEvent } from "@/contracts/SpeechEvent";
import type { SpeechApi } from "@/pages/listening";

/** One locally loaded language at a time. Audio is transferred directly to
 * the worker, never through an agent, the network or a command interpreter. */
export function tinySpeech(onHidden: SpeechApi["onHidden"]): SpeechApi {
  let worker: Worker | undefined;
  let loaded = "";
  let ready = false;
  let listener: ((event: SpeechEvent) => void) | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let queued = 0;
  function dispose() {
    clearTimeout(idle);
    worker?.terminate();
    worker = undefined;
    loaded = "";
    ready = false;
    queued = 0;
  }
  function report(event: SpeechEvent) {
    const tell = listener;
    if (event.kind === "failed" || event.kind === "stopped") {
      listener = undefined;
      if (event.kind === "stopped" && ready) {
        ready = false;
        queued = 0;
        idle = setTimeout(dispose, 60_000);
      } else dispose();
    }
    if (event.kind === "ready") ready = true;
    tell?.(event);
  }
  return {
    streaming: true,
    onHidden,
    available: async () => true,
    async start(language, words, tell) {
      if (listener) throw new Error("Another message is already using dictation.");
      if (language !== "sv" && language !== "en") throw new Error("Choose Swedish or English for dictation.");
      clearTimeout(idle);
      if (loaded !== language) dispose();
      if (!worker) {
        const made = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
        worker = made;
        loaded = language;
        made.onmessage = ({ data }: MessageEvent<SpeechEvent | "processed">) => {
          if (worker !== made) return;
          if (data === "processed") queued--;
          else report(data);
        };
        made.onerror = () => {
          if (worker === made) report({ kind: "failed", message: "TinyASR could not run. Restart Squad and try again." });
        };
      }
      listener = tell;
      ready = false;
      worker.postMessage({ language, words });
    },
    async audio(pcm) {
      if (!ready || !worker) return;
      if (++queued > 250) {
        report({ kind: "failed", message: "Dictation fell behind. Try a shorter message." });
        return;
      }
      worker.postMessage(pcm, [pcm]);
    },
    async stop() {
      if (!listener) return;
      if (ready) worker?.postMessage("stop");
      else report({ kind: "stopped" });
    },
  };
}
