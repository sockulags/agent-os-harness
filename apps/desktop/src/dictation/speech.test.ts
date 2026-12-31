import { beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { SpeechEvent } from "@/contracts/SpeechEvent";
import { tinySpeech } from "./speech";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));

const call = vi.mocked(invoke);
beforeEach(() => { call.mockReset(); });

function request(index: number) {
  return call.mock.calls[index]![1] as { id: string; onEvent: { onmessage(e: SpeechEvent): void } };
}

it("sends raw audio only after ready and before stop, tagged with the recording", async () => {
  const api = tinySpeech(() => () => undefined);
  const listener = vi.fn();
  const audio = new Int16Array([0, 40, -100]).buffer;
  await api.start("sv", ["Squad"], listener);
  const { id, onEvent } = request(0);
  expect(call).toHaveBeenCalledWith("dictation_start", { id, language: "sv", engine: "tinyAsr", words: ["Squad"], onEvent });
  await api.audio(audio);
  expect(call).toHaveBeenCalledOnce();
  onEvent.onmessage({ kind: "ready" });
  await api.audio(audio);
  expect(call).toHaveBeenLastCalledWith("dictation_audio", new Uint8Array(audio), { headers: { recording: id } });
  await api.stop();
  await api.audio(audio);
  expect(call).toHaveBeenLastCalledWith("dictation_stop", { id });
  onEvent.onmessage({ kind: "sentence", text: "Sista ordet." });
  onEvent.onmessage({ kind: "stopped" });
  expect(listener.mock.calls.flat()).toEqual([{ kind: "ready" }, { kind: "sentence", text: "Sista ordet." }, { kind: "stopped" }]);
});

it("keeps a cancelled download's late replies out of the next recording", async () => {
  const api = tinySpeech(() => () => undefined);
  const listener = vi.fn();
  await api.start("en", [], listener);
  const first = request(0);
  await expect(api.start("sv", [], listener)).rejects.toThrow("already");
  await api.stop();
  first.onEvent.onmessage({ kind: "stopped" });
  await api.start("sv", [], listener);
  const second = request(2);
  expect(second.id).not.toEqual(first.id);
  first.onEvent.onmessage({ kind: "ready" });
  first.onEvent.onmessage({ kind: "stopped" });
  expect(listener).toHaveBeenCalledExactlyOnceWith({ kind: "stopped" });
  second.onEvent.onmessage({ kind: "ready" });
  expect(listener).toHaveBeenCalledTimes(2);
});

it("can start over after a rejected command or a failed model download", async () => {
  const api = tinySpeech(() => () => undefined);
  const listener = vi.fn();
  call.mockRejectedValueOnce(new Error("Busy"));
  await expect(api.start("sv", [], listener)).rejects.toThrow("Busy");
  await api.start("sv", [], listener);
  request(1).onEvent.onmessage({ kind: "failed", message: "Bad model" });
  await api.start("en", [], listener);
  expect(call).toHaveBeenCalledTimes(3);
});
