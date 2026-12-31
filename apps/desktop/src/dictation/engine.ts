import type { DictationLanguage } from "@/contracts/DictationLanguage";
import type { SpeechEvent } from "@/contracts/SpeechEvent";

// TinyASR's web/wasm allocator and include/tinyasr.h. A worker owns one
// language model and can run many successive, independent sessions on it.
interface Wasm {
  memory: WebAssembly.Memory;
  tinyasr_alloc(size: number): number;
  tinyasr_dealloc(address: number, size: number): void;
  tinyasr_clock(): number;
  tinyasr_load(asr: number, length: number, vad: number, vadLength: number, error: number, capacity: number): number;
  tinyasr_session_new(model: number, language: number, clock: number, beam: number, lowCpu: number, error: number, capacity: number): number;
  tinyasr_session_set_context(session: number, phrases: number, description: number, caption: number, score: number): void;
  tinyasr_session_push(session: number, samples: number, count: number): number;
  tinyasr_session_finish(session: number): number;
  tinyasr_session_free(session: number): void;
}

type Word = { text: string; join?: boolean };
type Result = { type: "partial"; open: Word[]; tail: Word[] } | { type: "commit"; words: Word[] } | { type: "eou" };
const line = (words: Word[]) => words.map((word, i) => (i && !word.join ? " " : "") + word.text).join("").trim();
const encode = (text: string) => new TextEncoder().encode(text + "\0");
const decoder = new TextDecoder();

export async function loadEngine(binary: ArrayBuffer, asr: Uint8Array, vad: Uint8Array, report: (event: SpeechEvent) => void) {
  const { instance } = await WebAssembly.instantiate(binary, { env: { now: () => performance.now() / 1000 } });
  const wasm = instance.exports as unknown as Wasm;
  // Allocations can grow memory and invalidate every previous typed view.
  function copy<R>(data: Uint8Array, run: (address: number) => R): R {
    const pointer = wasm.tinyasr_alloc(data.length);
    if (!pointer) throw new Error("Not enough memory to start dictation.");
    try {
      new Uint8Array(wasm.memory.buffer, pointer, data.length).set(data);
      return run(pointer);
    } finally {
      wasm.tinyasr_dealloc(pointer, data.length);
    }
  }
  const model = copy(asr, a => copy(vad, v => wasm.tinyasr_load(a, asr.length, v, vad.length, 0, 0)));
  if (!model) throw new Error("Could not load the speech model.");
  let session = 0;
  function events(address: number) {
    const bytes = new Uint8Array(wasm.memory.buffer, address);
    const results: Result[] = JSON.parse(decoder.decode(bytes.subarray(0, bytes.indexOf(0))));
    for (const result of results) {
      if (result.type === "partial") report({ kind: "partial", text: line([...result.open, ...result.tail]) });
      if (result.type === "commit") report({ kind: "sentence", text: line(result.words) });
    }
  }
  return {
    start(language: DictationLanguage, terms: string[]) {
      // Low CPU mode uses beam 1 for live refreshes and beam 4 for final passes.
      session = copy(encode(language), code => wasm.tinyasr_session_new(model, code, wasm.tinyasr_clock(), 4, 1, 0, 0));
      if (!session) throw new Error("Could not start dictation in this language.");
      // Match the upstream default score for an explicit phrase list.
      if (terms.length) copy(encode(terms.join("\n")), phrases => wasm.tinyasr_session_set_context(session, phrases, 0, 0, 1.3));
    },
    push(pcm: ArrayBuffer) {
      const samples = Float32Array.from(new Int16Array(pcm), sample => sample / 32768);
      copy(new Uint8Array(samples.buffer), address => events(wasm.tinyasr_session_push(session, address, samples.length)));
    },
    finish() {
      events(wasm.tinyasr_session_finish(session));
      wasm.tinyasr_session_free(session);
      session = 0;
    },
  };
}
