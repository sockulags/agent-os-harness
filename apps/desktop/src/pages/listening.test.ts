import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { SpeechEvent } from "@/contracts/SpeechEvent";
import { SAMPLE_ROWS } from "@/fixtures/sample-sidebar";
import { Listening, type SpeechApi } from "./listening";
import { ThinkStore } from "./thinkStore";

beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); });
afterEach(() => vi.useRealTimers());

const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const rows = SAMPLE_ROWS.map((row, index) => ({ ...row, decisions: index ? undefined :
  [{ id: "c1", question: "Where?", options: ["At checkout", "In settings"], recommended: null, reviewInThread: false }] }));

async function setup() {
  const store = new ThinkStore();
  store.deps = { rows, openId: null, ask: vi.fn(async () => ({ notes: [], actions: [], reply: "" })), forget: async () => undefined, search: async () => [],
    open: vi.fn(), compose: () => true, send: vi.fn(async () => undefined), answer: vi.fn(async () => undefined) };
  const sessions: ((event: SpeechEvent) => void)[] = [];
  const speech = { available: async () => true, start: vi.fn<SpeechApi["start"]>(async (_language, _words, onEvent) => { sessions.push(onEvent); }),
    audio: vi.fn(async () => undefined), stop: vi.fn(async () => undefined), onHidden: () => () => undefined };
  const close = vi.fn<() => void>();
  let sound: (pcm: ArrayBuffer) => void = () => undefined;
  let lose: () => void = () => undefined;
  const open = vi.fn(async (onSound: typeof sound, onLost: typeof lose): Promise<() => void> => { sound = onSound; lose = onLost; return close; });
  const listening = new Listening(store, speech, open);
  await listening.start("sv", ["Harness"]);
  const tell = (event: SpeechEvent) => sessions.at(-1)!(event);
  tell({ kind: "ready" });
  return { store, speech, open, close, listening, sessions, tell,
    ask: vi.mocked(store.deps.ask), answer: vi.mocked(store.deps.answer),
    sound: () => sound(new ArrayBuffer(3200)), lose: () => lose(),
    began: () => tell({ kind: "voice", on: true }),
    ended: (text: string) => { tell({ kind: "voice", on: false }); tell({ kind: "sentence", text }); } };
}

it("shows words at once and hears the thought after a pause", async () => {
  const mic = await setup();
  mic.began();
  mic.tell({ kind: "partial", text: "Glaset känns" });
  expect(mic.store.snapshot().hearing).toBe("Glaset känns");
  await later(3000);
  expect(mic.ask).not.toHaveBeenCalled();
  mic.ended("Glaset känns segt.");
  await later(100);
  mic.began();
  await later(1000);
  expect(mic.ask).not.toHaveBeenCalled();
  mic.ended("Mest i mobilen.");
  await later(300);
  expect(mic.ask).toHaveBeenCalledExactlyOnceWith("Glaset känns segt. Mest i mobilen.", expect.anything());
  expect(mic.store.snapshot().hearing).toBe("");
});

it("hears someone who keeps talking in parts, but never a fixed phrase", async () => {
  const mic = await setup();
  mic.began();
  mic.ended("Ett långt resonemang.");
  mic.began();
  await later(4100);
  mic.ended("Som fortsätter.");
  mic.began();
  await later(100);
  expect(mic.ask).toHaveBeenCalledTimes(1);
  mic.ended("");
  await later(300);
  mic.began();
  mic.ended("Två, kör.");
  mic.began();
  await later(6000);
  expect(mic.answer).not.toHaveBeenCalled();
  mic.ended("Men vänta.");
  await later(300);
  expect(mic.answer).not.toHaveBeenCalled();
});

it("answers with the voice alone, on yes", async () => {
  const mic = await setup();
  mic.began();
  mic.ended("2");
  await later(300);
  expect(mic.store.snapshot().picked?.answer).toBe("In settings");
  expect(mic.answer).not.toHaveBeenCalled();
  mic.began();
  mic.ended("Ja.");
  await later(300);
  expect(mic.answer).toHaveBeenCalledExactlyOnceWith(rows[0]!.meta.id, "c1", "In settings");
  expect(mic.ask).not.toHaveBeenCalled();
});

it("ties words to what was on screen when they began", async () => {
  const mic = await setup();
  mic.began();
  mic.store.deps = { ...mic.store.deps, rows: [{ ...rows[0]!, decisions: [{ ...rows[0]!.decisions![0]!, id: "c9" }] }] };
  mic.ended("Två, kör.");
  await later(300);
  expect(mic.answer).not.toHaveBeenCalled();
  expect(mic.store.snapshot().reply).toMatch(/question changed/);
});

it("drops noise and the lines Whisper makes up in silence", async () => {
  const mic = await setup();
  for (const text of ["", "Undertexter av Amara.org-gemenskapen", "Tack för att du tittade!"]) {
    mic.began();
    mic.ended(text);
    await later(500);
  }
  expect(mic.ask).not.toHaveBeenCalled();
});

it("closes the microphone at once and still hears the last words", async () => {
  const mic = await setup();
  mic.began();
  mic.listening.stop();
  expect(mic.close).toHaveBeenCalledOnce();
  expect(mic.listening.snapshot()).toMatchObject({ on: false, phase: "finishing" });
  mic.ended("Sista tanken.");
  mic.tell({ kind: "stopped" });
  await later(0);
  expect(mic.ask).toHaveBeenCalledExactlyOnceWith("Sista tanken.", expect.anything());
  expect(mic.listening.snapshot().phase).toBe("off");
});

it("closes a microphone that opens after it was turned off", async () => {
  const mic = await setup();
  mic.listening.stop();
  mic.tell({ kind: "stopped" });
  let opened: (close: () => void) => void = () => undefined;
  mic.open.mockImplementationOnce(() => new Promise(done => { opened = done; }));
  const starting = mic.listening.start("sv", []);
  await later(0);
  mic.listening.stop();
  const close = vi.fn();
  opened(close);
  await starting;
  expect(close).toHaveBeenCalledOnce();
});

it("ignores a session that is over", async () => {
  const mic = await setup();
  mic.listening.stop();
  mic.tell({ kind: "stopped" });
  await mic.listening.start("sv", []);
  mic.sessions[0]!({ kind: "voice", on: true });
  mic.sessions[0]!({ kind: "sentence", text: "Gammalt" });
  mic.sessions[0]!({ kind: "failed", message: "Old" });
  await later(5000);
  expect(mic.ask).not.toHaveBeenCalled();
  expect(mic.listening.snapshot()).toMatchObject({ on: true, error: "" });
});

it("goes off with a reason, keeping what was heard", async () => {
  const mic = await setup();
  mic.began();
  mic.ended("En tanke.");
  mic.lose();
  await later(0);
  expect(mic.answer).not.toHaveBeenCalled();
  expect(mic.ask).toHaveBeenCalledOnce();
  expect(mic.close).toHaveBeenCalledOnce();
  expect(mic.speech.stop).toHaveBeenCalledOnce();
  expect(mic.listening.snapshot()).toEqual({ on: false, phase: "off", error: "The microphone was disconnected." });
});

it("goes off by itself when nobody speaks", async () => {
  const mic = await setup();
  await later(5 * 60_000 - 1000);
  mic.sound();
  expect(mic.listening.snapshot().on).toBe(true);
  await later(2000);
  mic.sound();
  expect(mic.listening.snapshot()).toMatchObject({ on: false, error: "The microphone went off after five quiet minutes." });
  expect(mic.close).toHaveBeenCalledOnce();
});

it("drops everything said before Start over, and pairs the words after it", async () => {
  const mic = await setup();
  mic.began();
  mic.ended("Gammal tanke.");
  mic.began();
  mic.store.clear();
  mic.tell({ kind: "partial", text: "Gammalt" });
  expect(mic.store.snapshot().hearing).toBe("");
  mic.ended("Gammalt slut.");
  await later(500);
  expect(mic.ask).not.toHaveBeenCalled();
  mic.began();
  mic.ended("Ny tanke.");
  await later(300);
  expect(mic.ask).toHaveBeenCalledExactlyOnceWith("Ny tanke.", expect.anything());
});

it("takes no yes from a sentence that was broken off", async () => {
  const mic = await setup();
  mic.began();
  mic.ended("Två.");
  await later(300);
  mic.began();
  mic.ended("Ja,");
  mic.began();
  mic.lose();
  await later(0);
  expect(mic.answer).not.toHaveBeenCalled();
});

it("waits for the last words before it starts again", async () => {
  const mic = await setup();
  mic.began();
  mic.listening.stop();
  await mic.listening.start("sv", []);
  expect(mic.listening.snapshot()).toMatchObject({ on: false, phase: "restarting" });
  expect(mic.speech.start).toHaveBeenCalledTimes(1);
  mic.ended("Sista tanken.");
  mic.tell({ kind: "stopped" });
  await later(0);
  expect(mic.ask).toHaveBeenCalledExactlyOnceWith("Sista tanken.", expect.anything());
  expect(mic.speech.start).toHaveBeenCalledTimes(2);
  mic.tell({ kind: "ready" });
  expect(mic.listening.snapshot()).toMatchObject({ on: true, phase: "listening" });
});

it("does not take the end of a longer sentence for a command", async () => {
  const mic = await setup();
  const id = rows[0]!.meta.id;
  mic.ask.mockResolvedValueOnce({ notes: [], actions: [{ do: "draft", thread: id, text: "Draft" }], reply: "" });
  mic.began();
  mic.ended("Be den mäta.");
  await later(1000);
  const send = vi.mocked(mic.store.deps.send);
  mic.began();
  mic.ended("Kanske borde vi vänta innan vi");
  mic.began();
  await later(4100);
  mic.ended("");
  mic.began();
  await later(200);
  mic.ended("skicka det.");
  await later(300);
  expect(send).not.toHaveBeenCalled();
  mic.began();
  mic.ended("Skicka.");
  await later(300);
  expect(send).toHaveBeenCalledExactlyOnceWith(id, "Draft");
});

it("closes the microphone when the backend stops by itself", async () => {
  const mic = await setup();
  mic.tell({ kind: "stopped" });
  expect(mic.close).toHaveBeenCalledOnce();
  expect(mic.listening.snapshot()).toMatchObject({ on: false, phase: "off" });
});

it("sends sound in order and stops after it", async () => {
  const mic = await setup();
  const order: string[] = [];
  let first: () => void = () => undefined;
  mic.speech.audio.mockImplementationOnce(() => new Promise(done => { first = () => { order.push("one"); done(undefined); }; }));
  mic.speech.audio.mockImplementation(async () => { order.push("two"); });
  mic.speech.stop.mockImplementation(async () => { order.push("stop"); });
  mic.sound();
  mic.sound();
  mic.listening.stop();
  await later(0);
  first();
  await later(0);
  expect(order).toEqual(["one", "two", "stop"]);
});

it("treats long speech cut without a pause as old after Start over", async () => {
  const mic = await setup();
  mic.began();
  mic.store.clear();
  mic.began();
  mic.tell({ kind: "sentence", text: "Gammalt" });
  mic.ended("skicka det.");
  await later(500);
  expect(mic.ask).not.toHaveBeenCalled();
  mic.began();
  mic.ended("Nytt.");
  await later(300);
  expect(mic.ask).toHaveBeenCalledExactlyOnceWith("Nytt.", expect.anything());
});

it("can take back a restart that waits, and never opens the microphone for it", async () => {
  const mic = await setup();
  mic.listening.stop();
  void mic.listening.toggle("sv", []);
  void mic.listening.toggle("sv", []);
  expect(mic.listening.snapshot().phase).toBe("finishing");
  void mic.listening.toggle("sv", []);
  // Closing the panel or the window stops it too.
  mic.listening.stop();
  mic.tell({ kind: "stopped" });
  await later(0);
  expect(mic.open).toHaveBeenCalledTimes(1);
  expect(mic.listening.snapshot()).toMatchObject({ on: false, phase: "off" });
});

it("closes a microphone that opens while a restart waits", async () => {
  const mic = await setup();
  mic.listening.stop();
  mic.tell({ kind: "stopped" });
  let opened: (close: () => void) => void = () => undefined;
  mic.open.mockImplementationOnce(() => new Promise(done => { opened = done; }));
  const starting = mic.listening.start("sv", []);
  await later(0);
  mic.listening.stop();
  void mic.listening.toggle("sv", []);
  const close = vi.fn();
  opened(close);
  await starting;
  expect(close).toHaveBeenCalledOnce();
});