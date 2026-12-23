import { api } from "./fixtures/threadApi";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { App } from "./App";
import type { ThreadItem } from "./contracts/ThreadItem";
import { thread } from "./fixtures/openThread";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";

describe("thread view", () => {
  it("shows each worker as a quiet step beside the chat that opens its own transcript", async () => {
    render(<App api={api()} initial={thread} />);

    const workers = await screen.findByRole("region", { name: "Workers" });
    expect(workers.textContent).toContain("1 of 2 workers done");
    expect(within(workers).getByRole("list", { name: "Helpers" }).textContent).toContain("Map the address form");
    const rows = within(workers).getAllByRole("listitem").filter((row) => row.dataset.kind !== "subagent");
    expect(rows).toHaveLength(2);
    // The main agent's own helper shows beside the workers.
    expect(workers.querySelector('[data-kind="subagent"]')?.textContent).toContain("Map the address form");
    expect(rows[0]?.textContent).toContain("Fix the form and add a test");
    expect(rows[0]?.textContent).toContain("builder · Codex");
    expect(rows[0]?.textContent).toContain("· done");
    expect(within(rows[0] as HTMLElement).getByRole("img", { name: "done" })).toBeTruthy();
    expect(rows[1]?.textContent).toContain("Review the fix");
    // Spec 72: a worker without a set model shows its provider as people read it.
    expect(rows[1]?.textContent).toContain("Claude");
    expect(within(rows[1] as HTMLElement).getByRole("img", { name: "working" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: /Transcript of/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show builder w1 on codex" }));
    expect(rows[0]?.textContent).toContain("gpt-5.5-codex");
    fireEvent.click(screen.getByRole("button", { name: "Show the change · 2 files" }));
    const transcript = screen.getByRole("region", { name: "Transcript of builder w1 on codex" });
    expect(within(transcript).getByText("pnpm test serialize")).toBeTruthy();
    expect(within(transcript).getByText("src/forms/serialize.test.ts")).toBeTruthy();
    expect(within(transcript).getByText("codex · 9,400 in / 610 out")).toBeTruthy();
    // The worker's tool calls stay out of the main agent's transcript.
    expect(document.querySelectorAll('[data-kind="tool"]')).toHaveLength(4);

    fireEvent.click(screen.getByRole("button", { name: "Hide builder w1 on codex" }));
    expect(screen.queryByRole("region", { name: /Transcript of/ })).toBeNull();
  });

  it("stops a running worker from its step, and offers no stop for a finished one", async () => {
    const calls = api();
    render(<App api={calls} initial={thread} />);

    await screen.findByRole("region", { name: "Workers" });
    fireEvent.click(screen.getByRole("button", { name: "Show builder w1 on codex" }));
    expect(screen.queryByRole("button", { name: "Stop builder w1 on codex" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show reviewer w2 on claude" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop reviewer w2 on claude" }));
    expect(calls.stopWorker).toHaveBeenCalledWith(SAMPLE_META.id, "w2");
  });

  it("puts the steps of one issue under it, with a check once every step is done", async () => {
    const [builder, reviewer] = SAMPLE_THREAD.workers;
    if (!builder || !reviewer) throw new Error("two workers");
    const workers = [
      { ...builder, id: "w1", group: "#12 Save the draft" },
      { ...reviewer, id: "w2", state: "done" as const, group: "#12 Save the draft" },
      { ...builder, id: "w3", state: "queued" as const, title: "Add the export", group: "#13 Export" },
    ];
    render(<App api={api({ ...SAMPLE_THREAD, workers })} initial={thread} />);

    const card = await screen.findByRole("region", { name: "Workers" });
    expect(card.textContent).toContain("1 of 2 parts done");
    const issue = within(card).getByRole("button", { name: /#12 Save the draft/ });
    expect(within(issue).getByRole("img", { name: "done" })).toBeTruthy();
    // A finished issue starts folded; its steps open under it.
    expect(issue.getAttribute("aria-expanded")).toBe("false");
    expect(within(card).queryByRole("button", { name: "Show builder w1 on codex" })).toBeNull();
    fireEvent.click(issue);
    expect(within(card).getByRole("button", { name: "Show builder w1 on codex" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Show reviewer w2 on claude" })).toBeTruthy();
    const next = within(card).getByRole("button", { name: /#13 Export/ });
    expect(within(next).getByRole("img", { name: "queued" })).toBeTruthy();
  });

  it("folds the card into a chip that drops it down over the chat", async () => {
    render(<App api={api()} initial={thread} />);

    await screen.findAllByRole("region", { name: "Workers" });
    expect(screen.getAllByRole("region", { name: "Workers" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Work overview, 1 of 2 workers done" }));
    const dropped = await screen.findByRole("dialog");
    expect(within(dropped).getByRole("region", { name: "Workers" })).toBeTruthy();
    expect(within(dropped).getByRole("button", { name: "Show builder w1 on codex" })).toBeTruthy();
  });

  it("keeps a failed worker visible in the compact overview beyond the first four rows", async () => {
    const [builder] = SAMPLE_THREAD.workers;
    if (!builder) throw new Error("expected a builder");
    const workers = Array.from({ length: 5 }, (_, i) => ({ ...builder, id: `w${i}` }));
    workers.push({ ...builder, id: "final", state: "failed" });
    render(<App api={api({ ...SAMPLE_THREAD, workers })} initial={thread} />);

    fireEvent.click(await screen.findByRole("button", { name: "Work overview, 5 of 6 workers done, worker failed" }));
    const dropped = await screen.findByRole("dialog");
    expect(within(dropped).getByRole("button", { name: "Show builder final on codex" })).toBeTruthy();
  });

  it("shows a setting the agent changed, with its reason, and undoes it", async () => {
    const calls = api();
    render(<App api={calls} initial={thread} />);

    const line = await screen.findByRole("note", { name: "Setting checks.commands.forms changed" });
    // Spec 72: the setting reads as words, with the key on hover.
    expect(line.textContent).toContain("Checks · Commands · Forms");
    expect(within(line).getByText("The forms tests are the check for this kind of bug.")).toBeTruthy();
    expect(line.textContent).toContain("unset → pnpm test forms");
    fireEvent.click(within(line).getByRole("button", { name: "Undo" }));
    expect(calls.undoSetting).toHaveBeenCalledWith(SAMPLE_META.id, 4);
  });

  it("offers no Undo on a change that was undone, and says what the undo did", async () => {
    const undone = SAMPLE_THREAD.items.flatMap((item): ThreadItem[] =>
      item.type === "setting"
        ? [
            { ...item, undoneBy: 5 },
            { ...item, change: { ...item.change, id: 5, before: item.change.after, after: null, undoes: 4 }, undoneBy: null },
          ]
        : [item],
    );
    render(<App api={api({ ...SAMPLE_THREAD, items: undone })} initial={thread} />);

    const [first, second] = await screen.findAllByRole("note", { name: "Setting checks.commands.forms changed" });
    if (!first || !second) throw new Error("two setting lines");
    expect(within(first).queryByRole("button", { name: "Undo" })).toBeNull();
    expect(within(first).getByText("undone")).toBeTruthy();
    expect(second.textContent).toContain("Undid change 4");
    expect(second.textContent).toContain("is unset again");
    expect(within(second).queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("shows no work card in a thread without workers or a task list", async () => {
    render(<App api={api({ ...SAMPLE_THREAD, workers: [], plan: [], subagents: [] })} initial={thread} />);

    await screen.findByRole("heading", { name: SAMPLE_META.title });
    expect(screen.queryByRole("region", { name: "Workers" })).toBeNull();
  });

  it("shows the task list open in the card before any worker starts", async () => {
    render(<App api={api({ ...SAMPLE_THREAD, workers: [], subagents: [] })} initial={thread} />);

    const card = await screen.findByRole("region", { name: "Workers" });
    expect(within(card).getByRole("group", { name: "Task list" }).querySelectorAll("li")).toHaveLength(3);
    expect(card.textContent).toContain("1 of 3 steps done");
  });
});

describe("spec 68: media in the thread", () => {
  it("spec 70: the work card shows what a running worker is doing", async () => {
    render(<App api={api()} initial={thread} />);
    const card = await screen.findByRole("region", { name: "Workers" });
    expect(within(card).getByLabelText("Doing now").textContent).toBe("Read src/forms/serialize.test.ts");
  });
});
