import { api } from "./fixtures/threadApi";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { App } from "./App";
import type { ThreadView } from "./contracts/ThreadView";
import { thread } from "./fixtures/openThread";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";

describe("thread view", () => {
  it("keeps the message when all thread slots are occupied", async () => {
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false }, {
      sendMessage: async () => { throw new Error("All thread slots are busy."); },
    });
    render(<App api={calls} initial={thread} />);
    const composer = await screen.findByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    fireEvent.change(composer, { target: { value: "Keep my request" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("All thread slots are busy.");
    expect(composer.value).toBe("Keep my request");
    fireEvent.change(composer, { target: { value: "" } });
  });

  it("targets the selected running thread and identifies its isolated checkout", async () => {
    const second = { ...SAMPLE_META, id: "parallel", title: "Parallel investigation" };
    const calls = api(SAMPLE_THREAD, {
      listThreads: async () => [SAMPLE_META, second].map((meta) => ({
        meta, status: "running" as const, questions: 0, lastActivity: meta.createdAt, older: false,
      })),
      threadView: async (id) => id === second.id
        ? { ...SAMPLE_THREAD, meta: second, isolatedWorktree: true }
        : SAMPLE_THREAD,
    });
    render(<App api={calls} initial={thread} />);
    fireEvent.click(await screen.findByRole("button", { name: second.title }));
    expect(await screen.findByText("Own working copy")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Stop the work" }));
    expect(calls.stopTurn).toHaveBeenCalledWith(second.id);
    fireEvent.click(screen.getByRole("button", { name: SAMPLE_META.title }));
    await screen.findByRole("heading", { name: SAMPLE_META.title });
    expect(screen.queryByText("Own working copy")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Stop the work" }));
    expect(calls.stopTurn).toHaveBeenLastCalledWith(SAMPLE_META.id);
  });

  it("sends a message when no turn runs, and shows an answered card as answered", async () => {
    const idle: ThreadView = {
      ...SAMPLE_THREAD,
      turnRunning: false,
      items: SAMPLE_THREAD.items.map((item) => (item.type === "card" ? { ...item, answer: "Refuse" } : item)),
    };
    const calls = api(idle);
    render(<App api={calls} initial={thread} />);

    expect(await screen.findByText("You answered: Refuse")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Fix it then" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "Fix it then", []);
  });

  it("sends on Enter, keeps Shift+Enter for a new line, and lets a message wait while a turn runs", async () => {
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false });
    render(<App api={calls} initial={thread} />);
    const box = await screen.findByLabelText("Message");
    fireEvent.change(box, { target: { value: "First line" } });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(calls.sendMessage).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "First line", []);
    cleanup();

    const busy = api();
    render(<App api={busy} initial={thread} />);
    const running = await screen.findByLabelText("Message");
    fireEvent.change(running, { target: { value: "Also check the tests" } });
    fireEvent.keyDown(running, { key: "Enter" });
    expect(busy.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "Also check the tests", []);
    cleanup();

    render(<App api={api({ ...SAMPLE_THREAD, queued: ["Also check the tests"] })} initial={thread} />);
    // The question comes first, so there is no way past it.
    const after = await screen.findByLabelText("Waiting message");
    expect(after.textContent).toContain("Queued until you answer");
    expect(within(after).queryByRole("button", { name: "Send now" })).toBeNull();
    cleanup();

    render(<App api={api({ ...SAMPLE_THREAD, items: SAMPLE_THREAD.items.filter((item) => item.type !== "card"), queued: ["Also check the tests"] })} initial={thread} />);
    expect((await screen.findByLabelText("Waiting message")).textContent).toContain("Queued until the agent is done");
  });

  it("changes the model and the trust level from the composer, for the next reply", async () => {
    const calls = api();
    render(<App api={calls} initial={thread} />);
    fireEvent.click(await screen.findByRole("button", { name: "Model, effort and permissions" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /Ask me/ }));
    expect(calls.changeChoice).toHaveBeenCalledWith(SAMPLE_META.id, expect.objectContaining({ trust: "ask" }));
  });
});

describe("spec 68: media in the thread", () => {
  it("spec 69: a waiting message can go now, be taken back, and Up brings back the last message", async () => {
    const calls = api({ ...SAMPLE_THREAD, items: SAMPLE_THREAD.items.filter((item) => item.type !== "card"), queued: ["Also check the tests"], queueRevision: 17 });
    render(<App api={calls} initial={thread} />);
    const waiting = await screen.findByLabelText("Waiting message");
    fireEvent.click(within(waiting).getByRole("button", { name: "Send now" }));
    expect(calls.steerTurn).toHaveBeenCalledWith(SAMPLE_THREAD.meta.id);
    fireEvent.click(within(waiting).getByRole("button", { name: "Edit" }));
    expect(calls.unqueueMessage).toHaveBeenCalledWith(SAMPLE_META.id, 0, 17);
    const box = screen.getByLabelText("Message") as HTMLTextAreaElement;
    await screen.findByDisplayValue("Also check the tests");
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.keyDown(box, { key: "ArrowUp" });
    expect(box.value).toBe("Why does the address form lose the postcode?");
  });

  it("spec 70: / offers the playbooks, Enter completes one", async () => {
    render(<App api={api({ ...SAMPLE_THREAD, turnRunning: false })} initial={thread} />);
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "/inv" } });
    const list = screen.getByRole("listbox", { name: "Skills" });
    expect(within(list).getAllByRole("option").map((option) => option.textContent)).toEqual(["/investigationInvestigation"]);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box.value).toBe("/investigation ");
  });

  it("spec 70: a long paste goes as a text file, and the thread can run again", async () => {
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false, pasteAsFileLines: 3 });
    render(<App api={calls} initial={thread} />);
    const box = await screen.findByLabelText("Message");
    fireEvent.paste(box, { clipboardData: { files: [], getData: () => "a\nb\nc\nd" } });
    expect(calls.saveAttachment).toHaveBeenCalledWith(expect.objectContaining({ name: "pasted.txt" }));
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Run again in a new thread" }));
    expect(calls.rerunThread).toHaveBeenCalledWith(SAMPLE_META.id);
  });

  it("spec 73: Enter goes into the running turn, Ctrl+Enter waits, and a message sent there shows it", async () => {
    const calls = api({
      ...SAMPLE_THREAD,
      items: [...SAMPLE_THREAD.items, { type: "user", at: "2026-12-10T14:03:00.000Z", text: "Also the footer", attachments: [], steered: true }],
    });
    render(<App api={calls} initial={thread} />);
    expect(await screen.findByText("Enter adds to this turn · Ctrl+Enter after it")).toBeTruthy();
    expect(screen.getByText("Added during the turn")).toBeTruthy();
    const box = screen.getByLabelText("Message");
    fireEvent.change(box, { target: { value: "Check the tests too" } });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "Check the tests too", [], true);
    cleanup();

    render(<App api={api({ ...SAMPLE_THREAD, followUp: "queue" })} initial={thread} />);
    expect(await screen.findByText("Enter sends after this turn · Ctrl+Enter adds to it")).toBeTruthy();
    cleanup();

    render(<App api={api({ ...SAMPLE_THREAD, turnRunning: false, items: [...SAMPLE_THREAD.items, { type: "compacted", provider: "claude", auto: true }] })} initial={thread} />);
    expect(await screen.findByText(/Context was full · Claude goes on in a fresh session/)).toBeTruthy();
  });

  it("spec 73: a model of another provider hands the thread over with that model", async () => {
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false, workers: [] });
    render(<App api={calls} initial={thread} />);
    fireEvent.click(await screen.findByRole("button", { name: "Model, effort and permissions" }));
    const codex = await screen.findByRole("group", { name: "Codex" });
    fireEvent.click(within(codex).getByRole("menuitemradio", { name: "gpt-5.5" }));
    expect(calls.switchMainAgent).toHaveBeenCalledWith(SAMPLE_META.id, "codex", "gpt-5.5");
    cleanup();

    // While a turn runs, the other providers wait for it.
    render(<App api={api()} initial={thread} />);
    fireEvent.click(await screen.findByRole("button", { name: "Model, effort and permissions" }));
    const waiting = await screen.findByRole("group", { name: "Codex" });
    expect(within(waiting).getByRole("menuitemradio", { name: "gpt-5.5" }).getAttribute("aria-disabled")).toBe("true");
  });
});
