import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Api } from "./api";
import { App } from "./App";
import type { ThinkReply } from "./contracts/ThinkReply";
import type { ThreadRow } from "./contracts/ThreadRow";
import { SAMPLE_ROWS } from "./fixtures/sample-sidebar";
import type { SpeechApi } from "./pages/listening";
import { ThinkAloud, useListening, useThinkStore } from "./pages/ThinkAloud";
import type { ThinkDeps } from "./pages/thinkStore";
import { previewApi } from "./preview";

const nothing: ThinkReply = { notes: [], actions: [], reply: "" };
const base = SAMPLE_ROWS.map(row => ({ ...row, decisions: undefined }));
const asks = (row: ThreadRow, id: string, reviewInThread = false): ThreadRow => ({ ...row, status: "waiting",
  decisions: [{ id, question: `Question ${id}?`, options: ["At checkout", "In settings"], recommended: null, reviewInThread }] });

beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.useRealTimers(); });

function deps(changes: Partial<ThinkDeps> = {}): ThinkDeps {
  return { rows: base, openId: null, ask: vi.fn(async () => nothing), forget: vi.fn(async () => undefined), search: vi.fn(async () => []),
    open: vi.fn(), compose: vi.fn(() => true), send: vi.fn(async () => undefined), answer: vi.fn(async () => undefined), ...changes };
}
function Panel({ value }: { value: ThinkDeps }) {
  const store = useThinkStore(value);
  return <ThinkAloud store={store} rows={value.rows} compact={false} inset={false} onClose={() => undefined} />;
}
const field = () => screen.getByRole("textbox", { name: "Think, ask or say what to do" });
async function say(text: string) {
  fireEvent.change(field(), { target: { value: text } });
  await act(async () => { fireEvent.keyDown(field(), { key: "Enter" }); });
}

it("reads a spoken answer back and sends it only on yes, without the model", async () => {
  const value = deps({ rows: [asks(base[0]!, "c1"), ...base.slice(1)] });
  render(<Panel value={value} />);
  await say("Två.");
  expect(screen.getByText("Answer “In settings”?")).toBeTruthy();
  expect(value.answer).not.toHaveBeenCalled();
  await say("Ja.");
  expect(value.answer).toHaveBeenCalledExactlyOnceWith(base[0]!.meta.id, "c1", "In settings");
  expect(value.ask).not.toHaveBeenCalled();
  expect(screen.queryByRole("region", { name: "Question" })).toBeNull();
});

it("forgets a picked answer when the user says something else", async () => {
  const value = deps({ rows: [asks(base[0]!, "c1")] });
  render(<Panel value={value} />);
  await say("ett");
  await say("Fast jag undrar om det stämmer.");
  await say("Ja");
  expect(value.answer).not.toHaveBeenCalled();
  expect(value.ask).toHaveBeenCalledTimes(2);
});

it("keeps the question on screen in place when another arrives before it", async () => {
  const value = deps({ rows: [base[0]!, asks(base[1]!, "c2")] });
  const { rerender } = render(<Panel value={value} />);
  rerender(<Panel value={{ ...value, rows: [asks(base[0]!, "c1"), asks(base[1]!, "c2")] }} />);
  expect(screen.getByText("Question c2?")).toBeTruthy();
  await say("ett, kör");
  expect(value.answer).toHaveBeenCalledExactlyOnceWith(base[1]!.meta.id, "c2", "At checkout");
  expect(screen.getByText("Question c1?")).toBeTruthy();
});

it("leaves permission and plan reviews in their thread", async () => {
  const value = deps({ rows: [asks(base[0]!, "c1", true)] });
  render(<Panel value={value} />);
  await say("ett, kör");
  expect(screen.queryByText("Question c1?")).toBeNull();
  expect(value.answer).not.toHaveBeenCalled();
});

it("brings a question back when its answer fails", async () => {
  const value = deps({ rows: [asks(base[0]!, "c1")], answer: vi.fn(async () => { throw new Error("Gone"); }) });
  render(<Panel value={value} />);
  await say("ett, kör");
  expect(screen.getByText("Question c1?")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toBe("Gone");
});

it("sends a draft on the word alone, once, and asks which when there are two", async () => {
  const id = base[0]!.meta.id;
  const ask = vi.fn(async (text: string): Promise<ThinkReply> => ({ ...nothing, actions: [{ do: "draft", thread: id, text }] }));
  const value = deps({ ask });
  render(<Panel value={value} />);
  await say("Mät tiden");
  await say("Skicka det.");
  expect(value.send).toHaveBeenCalledExactlyOnceWith(id, "Mät tiden");
  await say("Första");
  await say("Andra saken");
  await say("Skicka");
  expect(value.send).toHaveBeenCalledTimes(1);
  await say("Skicka två");
  expect(value.send).toHaveBeenLastCalledWith(id, "Andra saken");
});

it("keeps a draft that could not be sent and speech that could not be heard", async () => {
  const id = base[0]!.meta.id;
  const ask = vi.fn(async (): Promise<ThinkReply> => ({ ...nothing, actions: [{ do: "draft", thread: id, text: "Measure" }] }));
  const value = deps({ ask, send: vi.fn(async () => { throw new Error("Offline"); }) });
  render(<Panel value={value} />);
  await say("Be den mäta");
  await say("Skicka");
  expect(screen.getByDisplayValue("Measure")).toBeTruthy();
  ask.mockRejectedValueOnce(new Error("No answer"));
  await say("En tanke");
  expect(screen.getByText(/No answer/)).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
  expect(screen.queryByText(/No answer/)).toBeNull();
});

it("hears dictation after a pause and typing on Enter", async () => {
  vi.useFakeTimers();
  const value = deps();
  render(<Panel value={value} />);
  const paste = (text: string) => { fireEvent.paste(field()); fireEvent.change(field(), { target: { value: text } }); };
  paste("Glaset känns");
  await act(() => vi.advanceTimersByTimeAsync(800));
  paste("Glaset känns segt");
  await act(() => vi.advanceTimersByTimeAsync(800));
  expect(value.ask).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(400));
  expect(value.ask).toHaveBeenCalledExactlyOnceWith("Glaset känns segt", expect.anything());
  fireEvent.change(field(), { target: { value: "Typed" } });
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(value.ask).toHaveBeenCalledTimes(1);
});

const drafting = (id: string) => vi.fn(async (text: string): Promise<ThinkReply> => ({ ...nothing, actions: [{ do: "draft", thread: id, text }] }));

it("does not offer one question's picked answer to the next", async () => {
  const value = deps({ rows: [asks(base[0]!, "c1"), asks(base[1]!, "c2")] });
  const { rerender } = render(<Panel value={value} />);
  await say("två");
  rerender(<Panel value={{ ...value, rows: [base[0]!, asks(base[1]!, "c2")] }} />);
  expect(screen.getByText("Question c2?")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Yes" })).toBeNull();
});

it("does not answer a question that took the place of the one spoken to", async () => {
  vi.useFakeTimers();
  const value = deps({ rows: [asks(base[0]!, "c1"), asks(base[1]!, "c2")] });
  const { rerender } = render(<Panel value={value} />);
  fireEvent.paste(field());
  fireEvent.change(field(), { target: { value: "Två, kör." } });
  rerender(<Panel value={{ ...value, rows: [base[0]!, asks(base[1]!, "c2")] }} />);
  await act(() => vi.advanceTimersByTimeAsync(1300));
  expect(value.answer).not.toHaveBeenCalled();
  expect(screen.getByText(/The question changed/)).toBeTruthy();
});

it("never sends an older draft when the one asked for did not come", async () => {
  const ask = drafting(base[0]!.meta.id);
  const value = deps({ ask });
  render(<Panel value={value} />);
  await say("Old");
  let fail: (error: Error) => void = () => undefined;
  ask.mockImplementationOnce(() => new Promise((_, no) => { fail = no; }));
  await say("New");
  await say("Skicka");
  await act(async () => fail(new Error("No answer")));
  expect(value.send).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue("Old")).toBeTruthy();
});

it("sends the draft asked for just before, not the older one", async () => {
  const id = base[0]!.meta.id;
  const ask = drafting(id);
  const value = deps({ ask });
  render(<Panel value={value} />);
  await say("Old");
  let done: (reply: ThinkReply) => void = () => undefined;
  ask.mockImplementationOnce(() => new Promise(ok => { done = ok; }));
  await say("New");
  await say("Skicka");
  await act(async () => done({ ...nothing, actions: [{ do: "draft", thread: id, text: "New" }] }));
  expect(value.send).toHaveBeenCalledExactlyOnceWith(id, "New");
});

/** Dictation is heard after a pause, and things change meanwhile. */
async function dictate(text: string, meanwhile: () => unknown) {
  vi.useFakeTimers();
  fireEvent.paste(field());
  fireEvent.change(field(), { target: { value: text } });
  await act(async () => { await meanwhile(); });
  await act(() => vi.advanceTimersByTimeAsync(1300));
}

it("does not send a draft when “skicka” meant yes to a question that is gone", async () => {
  const value = deps({ ask: drafting(base[1]!.meta.id), rows: [asks(base[0]!, "c1"), base[1]!] });
  const { rerender } = render(<Panel value={value} />);
  await say("Mät tiden");
  await say("två");
  await dictate("Skicka", () => rerender(<Panel value={{ ...value, rows: [base[0]!, base[1]!] }} />));
  expect(value.send).not.toHaveBeenCalled();
  expect(value.answer).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue("Mät tiden")).toBeTruthy();
});

it("does not send the older draft when the newer one fails before “skicka” arrives", async () => {
  const ask = drafting(base[0]!.meta.id);
  const value = deps({ ask });
  render(<Panel value={value} />);
  await say("Old");
  let fail: (error: Error) => void = () => undefined;
  ask.mockImplementationOnce(() => new Promise((_, no) => { fail = no; }));
  await say("New");
  await dictate("Skicka", () => fail(new Error("No answer")));
  expect(value.send).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue("Old")).toBeTruthy();
});

it("reads an answer back when its question only just took the place of another", async () => {
  vi.useFakeTimers();
  const value = deps({ rows: [asks(base[0]!, "c1"), asks(base[1]!, "c2")] });
  const { rerender } = render(<Panel value={value} />);
  rerender(<Panel value={{ ...value, rows: [base[0]!, asks(base[1]!, "c2")] }} />);
  await say("två, kör");
  expect(value.answer).not.toHaveBeenCalled();
  await say("ja");
  expect(value.answer).toHaveBeenCalledExactlyOnceWith(base[1]!.meta.id, "c2", "In settings");
});

it("takes “skicka det” beside a read-back as yes to the answer, not as the draft", async () => {
  const value = deps({ ask: drafting(base[1]!.meta.id), rows: [asks(base[0]!, "c1"), base[1]!] });
  render(<Panel value={value} />);
  await say("Mät tiden");
  await say("två");
  await say("Skicka det.");
  expect(value.answer).toHaveBeenCalledExactlyOnceWith(base[0]!.meta.id, "c1", "In settings");
  expect(value.send).not.toHaveBeenCalled();
});

it("forgets dictation that waits when starting over, but keeps typed text", async () => {
  const value = deps();
  render(<Panel value={value} />);
  await dictate("Gammalt", () => fireEvent.click(screen.getByRole("button", { name: "Start over" })));
  expect(value.ask).not.toHaveBeenCalled();
  fireEvent.change(field(), { target: { value: "Typed" } });
  fireEvent.click(screen.getByRole("button", { name: "Start over" }));
  await act(async () => { fireEvent.keyDown(field(), { key: "Enter" }); });
  expect(value.ask).toHaveBeenCalledExactlyOnceWith("Typed", expect.anything());
});

it("keeps a draft's number while others are sent", async () => {
  const id = base[0]!.meta.id;
  const value = deps({ ask: drafting(id) });
  render(<Panel value={value} />);
  for (const text of ["First", "Second", "Third"]) await say(text);
  await say("Skicka ett");
  await say("Skicka två");
  expect(vi.mocked(value.send).mock.calls).toEqual([[id, "First"], [id, "Second"]]);
});

it("keeps a spoken answer that could not be sent", async () => {
  const value = deps({ rows: [asks(base[0]!, "c1")], answer: vi.fn(async () => { throw new Error("Gone"); }) });
  render(<Panel value={value} />);
  await say("svara Bara på mobilen");
  await say("ja");
  // Another thought in between does not lose it.
  await say("En tanke");
  expect(screen.getByText(/Not sent: “Bara på mobilen”/)).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Use it" })); });
  expect(screen.getByText("Answer “Bara på mobilen”?")).toBeTruthy();
});

it("does not bring a starting message back with a draft", async () => {
  let started: (id: string) => void = () => undefined;
  const api: Api = { ...previewApi, startThread: () => new Promise(done => { started = done; }),
    thinkAloud: async () => ({ ...nothing, actions: [{ do: "draft", thread: null, text: "Look into the glass" }] }) };
  render(<App api={api} restore />);
  const button = await screen.findByRole("button", { name: "Think aloud" });
  const form = () => document.querySelector<HTMLTextAreaElement>("main textarea:not([aria-label='Follow-up draft'])")!;
  await waitFor(() => expect(form()).toBeTruthy());
  fireEvent.change(form(), { target: { value: "Fix the form" } });
  await waitFor(() => expect(screen.getByRole("button", { name: "Start thread" })).toHaveProperty("disabled", false));
  fireEvent.keyDown(form(), { key: "Enter" });
  await screen.findByText("Starting thread…");
  fireEvent.click(button);
  await say("Kör på glaset i en ny tråd");
  await say("Skicka");
  expect(screen.getByText(/Another thread is starting/)).toBeTruthy();
  expect(screen.getByDisplayValue("Look into the glass")).toBeTruthy();
  await act(async () => started("t1"));
  await say("Skicka");
  await waitFor(() => expect(form().value).toBe("Look into the glass"));
});

it("opens with Ctrl+J and puts a new thread's draft in the form without sending it", async () => {
  const startThread = vi.fn(async () => "t-new");
  const api: Api = { ...previewApi, startThread, thinkAloud: async () => ({ notes: ["Glass is slow"], actions: [{ do: "draft", thread: null, text: "Look into the glass" }], reply: "" }) };
  render(<App api={api} restore />);
  await screen.findByRole("button", { name: "Think aloud" });
  fireEvent.keyDown(window, { key: "j", ctrlKey: true });
  await waitFor(() => expect(document.activeElement).toBe(field()));
  await say("Kör på det i en ny tråd");
  await screen.findByText("Glass is slow");
  await say("Skicka");
  await waitFor(() => expect(screen.getAllByDisplayValue("Look into the glass")).toHaveLength(1));
  expect(startThread).not.toHaveBeenCalled();
  await waitFor(() => expect(document.activeElement).toBe(field()));
  fireEvent.keyDown(window, { key: "j", ctrlKey: true });
  expect(screen.queryByRole("complementary", { name: "Think aloud" })).toBeNull();
});

it("turns the microphone off when the window is closed to the tray", async () => {
  let hide: () => void = () => undefined;
  const speech: SpeechApi = { available: async () => true, start: async () => undefined, audio: async () => undefined, stop: vi.fn(async () => undefined),
    onHidden: listener => { hide = listener; return () => undefined; } };
  const close = vi.fn();
  const open = async () => close;
  function WithMicrophone({ value }: { value: ThinkDeps }) {
    const store = useThinkStore(value);
    return <ThinkAloud store={store} microphone={useListening(store, speech, [], open)} rows={value.rows} compact={false} inset={false} onClose={() => undefined} />;
  }
  render(<WithMicrophone value={deps()} />);
  const button = await screen.findByRole("button", { name: "Microphone" });
  // It says that it is experimental and what it needs, also to a screen reader.
  const note = document.getElementById(button.getAttribute("aria-describedby") ?? "");
  expect(note?.textContent).toMatch(/Experimental.*Referat’s dictation component/);
  await act(async () => { fireEvent.click(button); });
  expect(button.getAttribute("aria-pressed")).toBe("true");
  await act(async () => hide());
  expect(close).toHaveBeenCalledOnce();
  expect(button.getAttribute("aria-pressed")).toBe("false");
});