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
  vi.mocked(openMicrophone).mockClear().mockResolvedValue(close);
  Element.prototype.checkVisibility ??= () => true;
});
afterEach(() => localStorage.clear());

async function open(enabled: boolean, page: Parameters<typeof App>[0]["initial"] = thread, start?: () => Promise<void>, first = false) {
  let tell: (event: SpeechEvent) => void = () => undefined;
  const speech = { streaming: true, available: async () => true, audio: vi.fn(async () => undefined), stop: vi.fn(async () => undefined), onHidden: () => () => undefined,
    start: vi.fn(async (_language: string, _words: string[], onEvent: typeof tell) => { tell = onEvent; await start?.(); }) };
  const settings = { ...SAMPLE_SETTINGS, values: [
    { key: "dictation.enabled", value: String(enabled), inFile: true, locked: false },
    { key: "dictation.language", value: '"en"', inFile: !first, locked: false },
  ] };
  const calls = api({ ...SAMPLE_THREAD, turnRunning: false, items: [] }, { dictation: speech, changeSetting: vi.fn(async () => undefined), settingsPage: async () => settings });
  render(<App api={calls} initial={page} />);
  const composer = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
  return { calls, speech, composer, tell: async (...events: SpeechEvent[]) => {
    // The microphone is on its way for a moment.
    await act(async () => undefined);
    await act(async () => events.forEach(event => tell(event)));
  } };
}
const sentence = (text: string): SpeechEvent[] => [{ kind: "partial", text: text.slice(0, 4) }, { kind: "sentence", text }];

it("hides the microphone when explicitly disabled", async () => {
  await open(false);
  expect(screen.queryByRole("button", { name: "Dictate" })).toBeNull();
});

it("writes speech at the caret and paints words that may still change", async () => {
  const { composer, speech, tell } = await open(true);
  fireEvent.change(composer, { target: { value: "Hej" } });
  fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
  await tell({ kind: "ready" }, { kind: "partial", text: "kan du" });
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
  await tell({ kind: "ready" }, { kind: "partial", text: "Fixa" });
  fireEvent.keyDown(composer, { key: "Enter" });
  expect(calls.sendMessage).not.toHaveBeenCalled();
  await act(async () => undefined);
  expect(speech.stop).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  await tell({ kind: "sentence", text: "Fixa buggen." }, { kind: "stopped" });
  expect(calls.sendMessage).toHaveBeenCalledExactlyOnceWith(SAMPLE_META.id, "Fixa buggen.", []);
  expect(composer.value).toBe("");
});

it("sends what is on screen at the second press", async () => {
  const { calls, composer, tell } = await open(true);
  fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
  await tell({ kind: "partial", text: "Fixa" });
  fireEvent.keyDown(composer, { key: "Enter" });
  fireEvent.keyDown(composer, { key: "Enter" });
  expect(calls.sendMessage).toHaveBeenCalledExactlyOnceWith(SAMPLE_META.id, "Fixa", []);
  await tell({ kind: "sentence", text: "Fixa buggen." }, { kind: "stopped" });
  expect(composer.value).toBe("");
});

it("keeps the message when the engine fails before the last words", async () => {
  const { calls, composer, tell } = await open(true);
  fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
  await tell(...sentence("Första meningen."));
  fireEvent.keyDown(composer, { key: "Enter" });
  await tell({ kind: "failed", message: "The speech engine stopped." });
  expect(screen.getByRole("alert").textContent).toContain("The speech engine stopped.");
  expect(calls.sendMessage).not.toHaveBeenCalled();
  expect(composer.value).toBe("Första meningen.");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("reports a failed start without opening the microphone", async () => {
  await open(true, thread, async () => { throw new Error("Could not load TinyASR."); });
  fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Could not load TinyASR.");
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

it("waits for a first choice, saves it once and waits for TinyASR before opening the microphone", async () => {
  const { calls, speech, tell, composer } = await open(true, thread, undefined, true);
  const mic = await screen.findByRole("button", { name: "Dictate" });
  fireEvent.click(mic);
  expect(screen.getByRole("dialog").textContent).toContain("Settings → General → Dictation");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(speech.start).not.toHaveBeenCalled();
  expect(calls.changeSetting).not.toHaveBeenCalled();
  expect(openMicrophone).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { key: "d", ctrlKey: true });
  fireEvent.click(screen.getByRole("button", { name: "Svenska" }));
  await act(async () => undefined);
  expect(calls.changeSetting).toHaveBeenCalledExactlyOnceWith("dictation.language", '"sv"', expect.any(String));
  expect(speech.start).toHaveBeenCalledWith("sv", ["Squad", "my-store"], expect.anything());
  expect(openMicrophone).not.toHaveBeenCalled();
  await tell({ kind: "ready" }, { kind: "partial", text: "Titta" });
  expect(openMicrophone).toHaveBeenCalledOnce();
  expect(document.querySelector(".spoken-word.italic")?.textContent).toBe("Titta");
  await tell({ kind: "sentence", text: "Titta här." });
  expect(composer.value).toBe("Titta här.");
  expect(document.querySelector(".spoken-word.italic")).toBeNull();
  fireEvent.click(mic);
  await tell({ kind: "stopped" });
  fireEvent.click(mic);
  await act(async () => undefined);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(speech.start).toHaveBeenCalledTimes(2);
  expect(calls.changeSetting).toHaveBeenCalledOnce();
});

it("never listens when saving the language fails", async () => {
  const { calls, speech } = await open(true, { kind: "new" }, undefined, true);
  vi.mocked(calls.changeSetting).mockRejectedValueOnce(new Error("Could not save your setting."));
  fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
  fireEvent.click(screen.getByRole("button", { name: "English" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Could not save your setting");
  expect(speech.start).not.toHaveBeenCalled();
  expect(openMicrophone).not.toHaveBeenCalled();
});

it("biases this project, corrects only spoken words and keeps edits to a live phrase", async () => {
  const { composer, speech, tell } = await open(true);
  fireEvent.click(await screen.findByRole("button", { name: "Project words" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Words and spellings" }), { target: { value: "GitHub = git hub, gifab\nTinyASR" } });
  fireEvent.click(screen.getByRole("button", { name: "Save words" }));
  fireEvent.change(composer, { target: { value: "git hub" } });
  fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
  await tell({ kind: "ready" }, { kind: "partial", text: "gifab" });
  expect(speech.start).toHaveBeenCalledWith("en", ["GitHub", "TinyASR", "Squad", "my-store"], expect.anything());
  expect(composer.value).toBe("git hub GitHub");
  await tell({ kind: "partial", text: "git hub is great" });
  expect(composer.value).toBe("git hub GitHub is great");
  fireEvent.change(composer, { target: { value: "git hub GitLab is great" } });
  await tell({ kind: "partial", text: "git hub is fine" }, { kind: "sentence", text: "GitHub is fine." });
  expect(composer.value).toBe("git hub GitLab is great");
  await tell(...sentence("Use git hub."));
  expect(composer.value).toBe("git hub GitLab is great Use GitHub.");
});

it("waits for audio still in the worker when no partial has arrived", async () => {
  const { composer, calls, tell } = await open(true);
  fireEvent.change(composer, { target: { value: "Check" } });
  fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
  await tell({ kind: "ready" });
  fireEvent.keyDown(composer, { key: "Enter" });
  expect(calls.sendMessage).not.toHaveBeenCalled();
  await tell({ kind: "sentence", text: "the build." }, { kind: "stopped" });
  expect(calls.sendMessage).toHaveBeenCalledExactlyOnceWith(SAMPLE_META.id, "Check the build.", []);
});

it("leaves a new draft alone after sending twice before the first words arrived", async () => {
  const { composer, calls, tell } = await open(true);
  fireEvent.change(composer, { target: { value: "Only this" } });
  fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
  await tell({ kind: "ready" });
  fireEvent.keyDown(composer, { key: "Enter" });
  fireEvent.keyDown(composer, { key: "Enter" });
  expect(calls.sendMessage).toHaveBeenCalledExactlyOnceWith(SAMPLE_META.id, "Only this", []);
  fireEvent.change(composer, { target: { value: "New draft" } });
  await tell(...sentence("Late words."), { kind: "stopped" });
  expect(composer.value).toBe("New draft");
});
