import { expect, it, vi } from "vitest";
import type { SwedishEngine } from "@/contracts/SwedishEngine";
import type { SpeechEvent } from "@/contracts/SpeechEvent";
import { DictatedText } from "@/pages/dictatedText";
import { Listening, type SpeechApi } from "@/pages/listening";
import { takeMicrophone } from "@/pages/microphoneLock";
import { chatSpeech } from "./engines";

const engine = (streaming: boolean, installed = true) => ({
  streaming, available: vi.fn(async () => installed), onHidden: () => () => undefined,
  start: vi.fn<SpeechApi["start"]>(async () => undefined), audio: vi.fn(async () => undefined), stop: vi.fn(async () => undefined),
});

it("sends Swedish to the chosen engine, and English to TinyASR", async () => {
  const [tiny, whisper] = [engine(true), engine(false)];
  let chosen: SwedishEngine = "kbWhisperLarge";
  const speech = chatSpeech(tiny, whisper, { check: async () => "installed" }, () => chosen, () => ["my-store"]);
  const tell = vi.fn();
  await speech.start("sv", ["GitHub"], tell);
  expect(whisper.start).toHaveBeenCalledExactlyOnceWith("sv", ["GitHub", "my-store"], tell);
  expect(speech.streaming).toBe(false);
  await speech.stop();
  expect(whisper.stop).toHaveBeenCalledOnce();
  await speech.start("en", ["GitHub"], tell);
  expect(tiny.start).toHaveBeenLastCalledWith("en", ["GitHub"], tell, "tinyAsr");
  expect(speech.streaming).toBe(true);
  chosen = "kbWhisperSmall";
  await speech.start("sv", [], tell);
  expect(tiny.start).toHaveBeenLastCalledWith("sv", [], tell, "kbWhisperSmall");
  expect(whisper.start).toHaveBeenCalledOnce();
  for (const [here, state] of [[false, "unsupported"], [true, "missing"]] as const)
    await chatSpeech(tiny, engine(false, here), { check: async () => state }, () => "kbWhisperLarge", () => []).start("sv", ["A"], tell);
  expect(tiny.start.mock.calls.slice(-2)).toEqual([1, 2].map(() => ["sv", ["A"], tell, "tinyAsr"]));
});

async function dictating(streaming: boolean) {
  let shown = "";
  let tell: (event: SpeechEvent) => void = () => undefined;
  let lose: () => void = () => undefined;
  const ear = new DictatedText("", { selection: () => [shown.length, shown.length], write: value => { shown = value; } });
  const speech = { ...engine(streaming), start: async (_l: string, _w: string[], on: typeof tell) => { tell = on; } };
  const mic = new Listening<number>({ keepsUnfinished: true, begin: ear.begin, isCurrent: ear.isCurrent, isCommand: ear.isCommand, hearing: ear.hearing, hear: ear.hear },
    speech, async (_sound, onLost) => { lose = onLost; return () => undefined; });
  await mic.start("sv", []);
  // A streaming engine opens the microphone when it is ready.
  const opened = streaming && new Promise<void>(done => { mic.subscribe(done); });
  tell({ kind: "ready" });
  await opened;
  if (!streaming) tell({ kind: "voice", on: true });
  return { ear, mic, tell: (event: SpeechEvent) => tell(event), lose: () => lose(), shown: () => shown };
}

for (const streaming of [true, false]) {
  const name = streaming ? "TinyASR" : "KB-Whisper";
  it(`keeps the words on screen when ${name} loses the microphone or fails`, async () => {
    const lost = await dictating(streaming);
    lost.tell({ kind: "partial", text: "Fixa buggen" });
    lost.lose();
    expect(lost.shown()).toBe("Fixa buggen");
    expect(lost.mic.snapshot()).toMatchObject({ phase: "off", error: "The microphone was disconnected." });
    const failed = await dictating(streaming);
    failed.tell({ kind: "partial", text: "Fixa buggen" });
    failed.tell({ kind: "failed", message: "Out of memory" });
    expect(failed.shown()).toBe("Fixa buggen");
  });

  it(`does not bring back words the user dropped from ${name}`, async () => {
    const { ear, tell, lose, shown } = await dictating(streaming);
    tell({ kind: "partial", text: "Fixa buggen" });
    ear.edited("");
    ear.drop();
    const before = shown();
    lose();
    expect(shown()).toBe(before);
  });
}

it("leaves the shared engine alone while another part has the microphone", async () => {
  const speech = engine(false);
  const mic = new Listening<number>(new DictatedText("", { selection: () => [0, 0], write: () => undefined }), speech, async () => () => undefined);
  const free = takeMicrophone();
  await mic.start("sv", []);
  expect(speech.start).not.toHaveBeenCalled();
  expect(mic.snapshot().error).toContain("Another part of Squad is listening");
  free();
  await mic.start("sv", []);
  expect(speech.start).toHaveBeenCalledOnce();
});
