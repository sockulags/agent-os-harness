import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { App } from "./App";
import { api } from "./fixtures/threadApi";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";

afterEach(() => { cleanup(); localStorage.clear(); });
const initial = { kind: "thread", id: SAMPLE_META.id } as const;

it("shows a queued follow-up in its original thread and allows taking it back", async () => {
  const calls = api({ ...SAMPLE_THREAD, queued: ["Is #1051 current?"], turnRunning: false, waitsFor: { type: "checkout" } }, {
    unqueueMessage: async () => ({ text: "Is #1051 current?", attachments: [] }),
  });
  render(<App api={calls} initial={initial} />);
  expect(await screen.findByText(/Sends when the project folder/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Send now" }).hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  expect(await screen.findByDisplayValue("Is #1051 current?")).toBeTruthy();
  expect(calls.sendMessage).not.toHaveBeenCalled();
});

it.each(["Jag går och lägger mig. Granska detta.", "Nattarbete: Testa sökningen", "I'm going to bed. Continue.", "/night until 08:00 run"])(
  "sends %s as ordinary text", async text => {
    const calls = api({ ...SAMPLE_THREAD, queued: [], turnRunning: false });
    render(<App api={calls} initial={initial} />);
    const composer = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.change(composer, { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, text, []);
  },
);
