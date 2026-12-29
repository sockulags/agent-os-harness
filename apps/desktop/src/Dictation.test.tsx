import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { App } from "./App";
import type { SpeechEvent } from "./contracts/SpeechEvent";
import { thread } from "./fixtures/openThread";
import { SAMPLE_SETTINGS } from "./fixtures/sample-settings";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";
import { openMicrophone } from "./pages/microphone";

vi.mock("./pages/microphone", () => ({ openMicrophone: vi.fn() }));
const close = vi.fn();
beforeEach(() => {
  localStorage.clear();
  close.mockClear();
  vi.mocked(openMicrophone).mockResolvedValue(close);
  Element.prototype.checkVisibility ??= () => true;
});
afterEach(() => localStorage.clear());

async function open(enabled: boolean, page: Parameters<typeof App>[0]["initial"] = thread, start?: () => Promise<void>) {
  let tell: (event: SpeechEvent) => void = () => undefined;
  const speech = { available: async () => true, audio: vi.fn(async () => undefined), stop: vi.fn(async () => undefined), onHidden: () => () => undefined,
    start: vi.fn(async (_language: string, _words: string[], onEvent: typeof tell) => { tell = onEvent; await start?.(); }) };
  const settings = { ...SAMPLE_SETTINGS, values: [
    { key: "dictation.enabled", value: String(enabled), inFile: true, locked: false },
    { key: "dictation.language", value: '"en"', inFile: true, locked: false },
  ] };
  const calls = api({ ...SAMPLE_THREAD, turnRunning: false, items: [] }, { speech, settingsPage: async () => settings });
  render(<App api={calls} initial={page} />);
  const composer = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
  return { calls, speech, composer, tell: async (...events: SpeechEvent[]) => {
    // The microphone is on its way for a moment.
    await act(async () => undefined);
    await act(async () => events.forEach(event => tell(event)));
  } };
}
const sentence = (text: string): SpeechEvent[] => [{ kind: "voice", on: true }, { kind: "partial", text: text.slice(0, 4) }, { kind: "voice", on: false }, { kind: "sentence", text }];

it("has no microphone until the setting is on", async () => {
  await open(false);
  expect(screen.queryByRole("button", { name: "Dictate" })).toBeNull();
});

it("writes speech at the caret and paints words that may still change", async () => {
  const { composer, speech, tell } = await open(true);
  fireEvent.change(composer, { target: { value: "Hej" } });
  fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
  await tell({ kind: "ready" }, { kind: "voice", on: true }, { kind: "partial", text: "kan du" });
  expect(speech.start).toHaveBeenCalledWith("en", expect.arrayContaining(["Squad"]), expect.anything());
  expect(composer.value).toBe("Hej kan du");
  expect(composer.selectionStart).toBe(10);
  expect([...document.querySelectorAll(".spoken-word")].map(word => word.textContent)).toEqual(["kan ", "du"]);
  await tell({ kind: "partial", text: "Kan du kolla" });
  expect(composer.value).toBe("Hej Kan du kolla");
  expect(document.querySelectorAll(".spoken-word")).toHaveLength(3);
});

it("sends when the last words are in, and turns the microphone off", async () => {
  const { calls, composer, speech, tell } = await open(true);
  fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
  await tell({ kind: "ready" }, { kind: "voice", on: true }, { kind: "partial", text: "Fixa" });
  fireEvent.keyDown(composer, { key: "Enter" });
  expect(calls.sendMessage).not.toHaveBeenCalled();
  await act(async () => undefined);
  expect(speech.stop).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  await tell({ kind: "voice", on: false }, { kind: "sentence", text: "Fixa buggen." }, { kind: "stopped" });
  expect(calls.sendMessage).toHaveBeenCalledExactlyOnceWith(SAMPLE_META.id, "Fixa buggen.", []);
  expect(composer.value).toBe("");
});

it("sends what is on screen at the second press", async () => {
  const { calls, composer, tell } = await open(true);
  fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
  await tell({ kind: "voice", on: true }, { kind: "partial", text: "Fixa" });
  fireEvent.keyDown(composer, { key: "Enter" });
  fireEvent.keyDown(composer, { key: "Enter" });
  expect(calls.sendMessage).toHaveBeenCalledExactlyOnceWith(SAMPLE_META.id, "Fixa", []);
  await tell({ kind: "voice", on: false }, { kind: "sentence", text: "Fixa buggen." }, { kind: "stopped" });
  expect(composer.value).toBe("");
});

it("keeps the message when the engine fails before the last words", async () => {
  const { calls, composer, tell } = await open(true);
  fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
  await tell(...sentence("Första meningen."), { kind: "voice", on: true });
  fireEvent.keyDown(composer, { key: "Enter" });
  await tell({ kind: "failed", message: "The speech engine stopped." });
  expect(screen.getByRole("alert").textContent).toContain("The speech engine stopped.");
  expect(calls.sendMessage).not.toHaveBeenCalled();
  expect(composer.value).toBe("Första meningen.");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("says what is missing when there is no engine", async () => {
  await open(true, thread, async () => { throw new Error("Listening needs the dictation component."); });
  fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Listening needs the dictation component.");
});

it("dictates a new thread with the keyboard", async () => {
  const { composer, tell } = await open(true, { kind: "new" });
  const button = await screen.findByRole("button", { name: "Dictate" });
  fireEvent.keyDown(window, { key: "d", ctrlKey: true });
  await act(async () => undefined);
  expect(button.getAttribute("aria-pressed")).toBe("true");
  await tell(...sentence("Bygg en sida."));
  expect(composer.value).toBe("Bygg en sida.");
  fireEvent.keyDown(window, { key: "d", ctrlKey: true });
  expect(button.getAttribute("aria-pressed")).toBe("false");
});
