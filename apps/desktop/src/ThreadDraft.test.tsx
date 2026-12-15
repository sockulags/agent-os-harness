import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { api } from "./fixtures/threadApi";
import { SAMPLE_THREAD } from "./fixtures/sample-thread";
import { loadFiles, saveFiles } from "./pages/composeState";

const file = { path: "proof.png", bytes: 42, kind: "image" as const };
const item = { text: "First", attachments: [file] };
const box = () => screen.getByLabelText("Message") as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function open(failSave = false) {
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  let navigate!: (id: string) => void;
  const calls = api(SAMPLE_THREAD, {
    threadView: async id => ({
      ...SAMPLE_THREAD, meta: { ...SAMPLE_THREAD.meta, id }, items: [], workers: [], plan: [],
      turnRunning: true, queued: [item.text], uncertain: [item],
    }),
    onOpenThread: callback => { navigate = callback; return () => {}; },
    unqueueMessage: async () => { await pending; return item; },
    stopTurn: async () => { await pending; return [item]; },
    dismissDelivery: () => pending,
    saveAttachment: async () => {
      await pending;
      if (failSave) throw new Error("Not enough disk space");
      return file;
    },
    sendMessage: vi.fn(async () => { await pending; throw new Error("Send failed"); }),
  });
  render(<App api={calls} initial={{ kind: "thread", id: "a" }} />);
  return {
    calls,
    switchTo: (id: string) => act(async () => { navigate(id); }),
    complete: () => act(async () => { finish(); }),
  };
}

it.each(["Edit", "Restore draft", "Stop", "Send"])("restores text and files to A when %s finishes in B", async action => {
  if (action === "Send") saveFiles("a", [{ file, preview: "" }]);
  const { calls, switchTo, complete } = open();
  await screen.findByLabelText("Message");
  if (action === "Send") type(item.text);
  const button = action === "Edit"
    ? within(screen.getByLabelText("Waiting message")).getByText("Edit")
    : screen.getByRole("button", { name: action });
  fireEvent.click(button);
  if (action === "Send") expect(calls.sendMessage).toHaveBeenCalledWith("a", item.text, [file]);
  type("Newer");
  await switchTo("b");
  type("Other");
  await complete();
  expect(box().value).toBe("Other");
  expect(screen.queryByText("Send failed")).toBeNull();
  expect(screen.queryByLabelText("Attached files")).toBeNull();
  await switchTo("a");
  expect(box().value).toBe("First\n\nNewer");
  expect(screen.getByAltText(file.path)).toBeTruthy();
  expect(loadFiles("b", String)).toEqual([]);
});

it("blocks an incomplete send and delivers a late save to the remounted composer", async () => {
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() { return "blob:proof"; }
    static revokeObjectURL() {}
  });
  const { calls, switchTo, complete } = open();
  await screen.findByLabelText("Message");
  type("Inspect");
  fireEvent.paste(box(), { clipboardData: { files: [new File(["proof"], file.path)] } });
  await switchTo("b");
  await switchTo("a");
  fireEvent.keyDown(box(), { key: "Enter" });
  expect(calls.sendMessage).not.toHaveBeenCalled();
  await complete();
  expect(screen.getByAltText(file.path)).toBeTruthy();
  expect(box().value).toBe("Inspect");
  expect(loadFiles("b", String)).toEqual([]);
});

it("keeps a failed save visible in the originating thread until acknowledged", async () => {
  const { calls, switchTo, complete } = open(true);
  await screen.findByLabelText("Message");
  type("Inspect");
  fireEvent.paste(box(), { clipboardData: { files: [new File(["proof"], file.path)] } });
  await switchTo("b");
  await switchTo("a");
  await complete();
  expect(screen.getByText(/Not enough disk space/)).toBeTruthy();
  fireEvent.keyDown(box(), { key: "Enter" });
  expect(calls.sendMessage).not.toHaveBeenCalled();
  await switchTo("b");
  expect(screen.queryByText(/Not enough disk space/)).toBeNull();
  await switchTo("a");
  fireEvent.click(screen.getByText("Continue without failed files"));
  fireEvent.keyDown(box(), { key: "Enter" });
  expect(calls.sendMessage).toHaveBeenCalledWith("a", "Inspect", []);
});

it("updates the new composer when the old Edit promise resolves after returning", async () => {
  const { switchTo, complete } = open();
  fireEvent.click(within(await screen.findByLabelText("Waiting message")).getByText("Edit"));
  await switchTo("b");
  await switchTo("a");
  type("Continuing");
  await complete();
  expect(box().value).toBe("First\n\nContinuing");
  expect(screen.getByAltText(file.path)).toBeTruthy();
});
