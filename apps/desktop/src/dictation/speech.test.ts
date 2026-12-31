import { afterEach, expect, it, vi } from "vitest";
import type { SpeechEvent } from "@/contracts/SpeechEvent";
import { tinySpeech } from "./speech";

const workers: FakeWorker[] = [];
class FakeWorker {
  constructor() { workers.push(this); }
  onmessage?: (event: { data: SpeechEvent }) => void;
  send(data: SpeechEvent) { this.onmessage?.({ data }); }
  postMessage = vi.fn();
  terminate = vi.fn();
}

function setup() {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", FakeWorker);
  const api = tinySpeech(() => () => undefined);
  const listener = vi.fn();
  return { api, listener };
}
afterEach(() => {
  workers.length = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("cancels a download and ignores late replies while another thread starts", async () => {
  const { api, listener } = setup();
  await api.start("en", [], listener);
  await api.stop();
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
  expect(listener).toHaveBeenCalledExactlyOnceWith({ kind: "stopped" });
  await api.start("sv", ["Squad"], listener);
  workers[0]!.send({ kind: "ready" });
  expect(listener).toHaveBeenCalledOnce();
  workers[1]!.send({ kind: "ready" });
  expect(listener).toHaveBeenCalledTimes(2);
});

it("transfers audio only while ready, reuses the loaded model and discards it on a language switch or idle", async () => {
  const { api, listener } = setup();
  const audio = new ArrayBuffer(16);
  await api.start("sv", ["Old"], listener);
  const first = workers[0]!;
  await api.audio(audio);
  expect(first.postMessage).toHaveBeenCalledOnce();
  first.send({ kind: "ready" });
  await api.audio(audio);
  expect(first.postMessage).toHaveBeenLastCalledWith(audio, [audio]);
  await api.stop();
  expect(first.postMessage).toHaveBeenLastCalledWith("stop");
  first.send({ kind: "stopped" });
  await api.start("sv", ["New"], listener);
  expect(first.postMessage).toHaveBeenLastCalledWith({ language: "sv", words: ["New"] });
  first.send({ kind: "ready" });
  await api.stop();
  first.send({ kind: "stopped" });
  await api.start("en", [], listener);
  expect(first.terminate).toHaveBeenCalledOnce();
  const second = workers[1]!;
  second.send({ kind: "ready" });
  await api.stop();
  second.send({ kind: "stopped" });
  vi.advanceTimersByTime(60_000);
  expect(second.terminate).toHaveBeenCalledOnce();
});

it("can start over after a corrupt model without reusing the failed worker", async () => {
  const { api, listener } = setup();
  await api.start("sv", [], listener);
  workers[0]!.send({ kind: "failed", message: "Bad model" });
  await api.start("sv", [], listener);
  expect(workers).toHaveLength(2);
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
});
