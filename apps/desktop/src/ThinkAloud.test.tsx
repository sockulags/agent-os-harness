import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Api } from "./api";
import { App } from "./App";
import type { ThinkReply } from "./contracts/ThinkReply";
import type { ThreadRow } from "./contracts/ThreadRow";
import { SAMPLE_ROWS } from "./fixtures/sample-sidebar";
import { ThinkAloud, useThinkStore } from "./pages/ThinkAloud";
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
    open: vi.fn(), compose: vi.fn(), send: vi.fn(async () => undefined), answer: vi.fn(async () => undefined), ...changes };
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
