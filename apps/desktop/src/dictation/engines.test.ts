import { expect, it, vi } from "vitest";
import type { SpeechEvent } from "@/contracts/SpeechEvent";
import { DictatedText } from "@/pages/dictatedText";
import { Listening, type SpeechApi } from "@/pages/listening";
import { takeMicrophone } from "@/pages/microphoneLock";
import { chatSpeech } from "./engines";

const engine = (streaming: boolean, installed = true) => ({
  streaming, available: vi.fn(async () => installed), onHidden: () => () => undefined,
  start: vi.fn<SpeechApi["start"]>(async () => undefined), audio: vi.fn(async () => undefined), stop: vi.fn(async () => undefined),
});
const settle = () => new Promise(done => setTimeout(done));

it("sends Swedish to KB-Whisper where it is installed, and everything else to TinyASR", async () => {
  const [tiny, whisper] = [engine(true), engine(false)];
  let always = false;
  const speech = chatSpeech(tiny, whisper, () => always, () => ["my-store"]);
  const tell = vi.fn();
  await speech.start("sv", ["GitHub"], tell);
  expect(whisper.start).toHaveBeenCalledExactlyOnceWith("sv", ["GitHub", "my-store"], tell);
  expect(speech.streaming).toBe(false);
  await speech.stop();
  expect(whisper.stop).toHaveBeenCalledOnce();
  await speech.start("en", ["GitHub"], tell);
  expect(tiny.start).toHaveBeenLastCalledWith("en", ["GitHub"], tell);
  expect(speech.streaming).toBe(true);
  always = true;
  await speech.start("sv", [], tell);
  expect(tiny.start).toHaveBeenLastCalledWith("sv", [], tell);
  expect(whisper.start).toHaveBeenCalledOnce();
  await chatSpeech(tiny, engine(false, false), () => false, () => []).start("sv", ["A"], tell);
  expect(tiny.start).toHaveBeenLastCalledWith("sv", ["A"], tell);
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
  tell({ kind: "ready" });
  await settle();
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
