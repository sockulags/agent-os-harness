import { api } from "./fixtures/threadApi";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { App } from "./App";
import { thread } from "./fixtures/openThread";
import { SAMPLE_CHOICES, SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";

describe("spec 68: media in the thread", () => {
  it("hides both retry controls when the restored worker has no live task", async () => {
    const calls = api({ ...SAMPLE_THREAD,
      workers: SAMPLE_THREAD.workers.filter(worker => worker.id === "w1").map(worker => ({ ...worker, state: "failed", canRestart: false })),
      graph: [{ task: { id: "build", text: "Save postal codes as text", dependsOn: [], status: null }, status: "failed", owner: "w1", waiting: [], retry: false }],
    });
    render(<App api={calls} initial={thread} />);
    const graph = within(await screen.findByRole("region", { name: "Tasks" }));
    expect(graph.queryByRole("button", { name: "Try build again" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show builder w1 on codex" }));
    expect(screen.getByRole("button", { name: /Show the change/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Run w1 again" })).toBeNull();
  });

  it("shows blocked dependencies and retries only the failed worker", async () => {
    const calls = api({ ...SAMPLE_THREAD, graph: [
        { task: { id: "build", text: "Save postal codes as text", dependsOn: [], status: null }, status: "failed", owner: "w1", waiting: [], retry: true },
        { task: { id: "docs", text: "Document the format", dependsOn: [], status: "completed" }, status: "completed", owner: null, waiting: [], retry: false },
        { task: { id: "test", text: "Check saved addresses", dependsOn: ["build", "docs"], status: null }, status: "blocked", owner: null, waiting: ["build"], retry: false },
      ] });
    render(<App api={calls} initial={thread} />);
    const graph = within(await screen.findByRole("region", { name: "Tasks" }));
    expect(graph.getByText(/Waiting for build/)).toBeTruthy();
    expect(graph.getAllByRole("button", { name: /^Try build again/ })).toHaveLength(1);
    fireEvent.click(graph.getByRole("button", { name: "Try build again" }));
    expect(calls.restartWorker).toHaveBeenCalledExactlyOnceWith(SAMPLE_META.id, "w1", null);
  });

  it("offers only approved alternatives when the previous model is excluded", async () => {
    const calls = api({
      ...SAMPLE_THREAD,
      workers: SAMPLE_THREAD.workers.map(worker => ({
        ...worker, canRestart: false, restartModels: [{ id: "sonnet", name: "Sonnet 5.5" }],
      })),
    });
    render(<App api={calls} initial={thread} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show reviewer w2 on claude" }));
    fireEvent.click(screen.getByRole("button", { name: "Run w2 again" }));
    const menu = within(await screen.findByRole("menu"));
    expect(menu.queryByRole("menuitem", { name: /Opus|Same model/ })).toBeNull();
    fireEvent.click(menu.getByRole("menuitem", { name: "Sonnet 5.5" }));
    expect(calls.restartWorker).toHaveBeenCalledWith(SAMPLE_META.id, "w2", "sonnet");
  });

  it("offers the new provider’s models when a failed worker runs again", async () => {
    const calls = api({
      ...SAMPLE_THREAD,
      workers: SAMPLE_THREAD.workers.map(worker => worker.id === "w2"
        ? {
            ...worker, state: "failed" as const, model: "standard", restartProvider: "codex",
            restartModels: [{ id: "standard", name: "codex Standard" }, { id: "gpt-5.5-codex", name: "gpt-5.5-codex" }],
          }
        : worker),
    }, {
      mainAgents: async () => SAMPLE_CHOICES.map(choice => ({
        ...choice,
        models: [...choice.models, { id: "standard", name: choice.provider + " Standard" }],
      })),
    });
    render(<App api={calls} initial={thread} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show reviewer w2 on claude" }));
    expect(screen.getByText("claude Standard")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Run w2 again" }));
    const menu = within(await screen.findByRole("menu"));
    expect(menu.getByRole("menuitem", { name: "Run on Codex" })).toBeTruthy();
    expect(menu.getByRole("menuitem", { name: "codex Standard" })).toBeTruthy();
    expect(menu.queryByRole("menuitem", { name: /Opus|Sonnet|Same model/ })).toBeNull();
    expect(menu.queryByRole("menuitem", { name: "gpt-5.5" })).toBeNull();
    fireEvent.click(menu.getByRole("menuitem", { name: "gpt-5.5-codex" }));
    expect(calls.restartWorker).toHaveBeenCalledWith(SAMPLE_META.id, "w2", "gpt-5.5-codex");
  });

  it("spec 71: the user writes to a running worker and runs a task again on another model", async () => {
    const calls = api();
    render(<App api={calls} initial={thread} />);
    await screen.findByRole("region", { name: "Workers" });
    fireEvent.click(screen.getByRole("button", { name: "Show reviewer w2 on claude" }));
    fireEvent.click(screen.getByRole("button", { name: "Message reviewer w2 on claude" }));
    fireEvent.change(screen.getByLabelText("Message to w2"), { target: { value: "Look at the tests too" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the worker" }));
    expect(calls.messageWorker).toHaveBeenCalledWith(SAMPLE_META.id, "w2", "Look at the tests too");
    fireEvent.click(screen.getByRole("button", { name: "Run w2 again" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Same model" }));
    expect(calls.restartWorker).toHaveBeenCalledWith(SAMPLE_META.id, "w2", null);
  });
});
