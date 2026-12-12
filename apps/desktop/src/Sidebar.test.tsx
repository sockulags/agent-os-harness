import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Api } from "./api";
import { App } from "./App";
import { SAMPLE_ROWS } from "./fixtures/sample-sidebar";
import { SAMPLE_CHOICES, SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";

function api(overrides: Partial<Api> = {}): Api {
  const fail = async () => {
    throw new Error("not in this test");
  };
  return {
    appVersion: async () => "1.2.3",
    windowShell: async () => ({ glass: false, customFrame: true }),
    probeMatrix: async () => null,
    themeOverride: async () => null,
    defaultTrust: async () => "standard",
    mainAgents: async () => SAMPLE_CHOICES,
    listThreads: async () => SAMPLE_ROWS,
    renameThread: async () => undefined,
    pinThread: async () => undefined,
    archiveThread: async () => undefined,
    stopThread: async () => undefined,
    openThreadFolder: async () => undefined,
    threadView: async () => SAMPLE_THREAD,
    listFolders: async () => ({ folder: null, parent: null, folders: [] }),
    startThread: async () => "",
    sendMessage: async () => undefined,
    saveAttachment: vi.fn(async (file: File) => ({ path: `C:\\media\\${file.name}`, kind: "image" as const, bytes: file.size })),
    renderSrc: (id: string) => `render://localhost/${id}`,
    renderLog: async () => undefined,
    mediaSrc: (path: string) => `media://${path}`,
    previewHtml: vi.fn(async () => "preview-id"),
    openMedia: vi.fn(async () => undefined),
    revealMedia: vi.fn(async () => undefined),
    changeChoice: async () => undefined,
    stopTurn: async () => [],
    steerTurn: async () => undefined,
    unqueueMessage: async () => null,
    dismissCard: async () => undefined,
    stopWorker: async () => undefined,
    messageWorker: async () => undefined,
    restartWorker: async () => undefined,
    compactThread: async () => undefined,
    undoSetting: async () => undefined,
    answerCard: async () => undefined,
    preferences: async () => "",
    savePreferences: async () => undefined,
    settingsPage: fail,
    changeSetting: async () => undefined,
    undoSettingChange: async () => undefined,
    agentOsSource: fail,
    fetchAgentOs: fail,
    resources: async () => ({ rows: [], sampleSeconds: 2 }),
    stopProcess: async () => undefined,
    runProbe: fail,
    onProbeProgress: () => () => undefined,
    onThreadChanged: () => () => undefined,
    onThreadLive: () => () => undefined,
    playbookCommands: async () => [{ name: "bug-fix", description: "Bug fix" }, { name: "investigation", description: "Investigation" }],
    rerunThread: vi.fn(async () => "t-new"),
    switchMainAgent: async () => undefined,
    checkForUpdates: async () => null,
    updateReady: async () => null,
    restartToUpdate: async () => undefined,
    onUpdateReady: () => () => undefined,
    onOpenThread: () => () => undefined,
    ...overrides,
  };
}

afterEach(cleanup);

const section = (name: string) => screen.getByRole("region", { name });
const titles = (name: string) =>
  within(section(name))
    .getAllByRole("listitem")
    .map((item) => item.querySelector("[aria-current]")?.getAttribute("aria-label"));

describe("sidebar (spec 61)", () => {
  it("groups threads by where they stand and folds old done threads", async () => {
    render(<App api={api()} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
    await screen.findByRole("region", { name: "Waiting for you" });

    expect(titles("Waiting for you")).toEqual(["Let customers save addresses at checkout", "Nightly import fails on empty rows"]);
    expect(within(section("Waiting for you")).getByRole("img", { name: "2 questions" })).toBeTruthy();
    expect(within(section("Waiting for you")).getByRole("img", { name: "stuck" }).textContent).toBe("!");
    expect(within(section("In progress")).getAllByRole("img", { name: "working" })).toHaveLength(5);
    expect(within(section("In progress")).getByRole("button", { name: SAMPLE_META.title }).getAttribute("aria-current")).toBe("true");

    // Done shows its count with the folded ones, and the fold opens on a click.
    expect(within(section("Done")).getByRole("heading").textContent).toBe("Done 7");
    expect(titles("Done")).toHaveLength(4);
    fireEvent.click(within(section("Done")).getByRole("button", { name: "3 older than a day" }));
    expect(titles("Done")).toHaveLength(7);
  });

  it("offers archive on threads that are not running and stop only on running ones", async () => {
    const archiveThread = vi.fn(async () => undefined);
    render(<App api={api({ archiveThread })} initial={{ kind: "new" }} />);
    await screen.findByRole("region", { name: "Done" });

    expect(within(section("In progress")).queryByRole("button", { name: /^Archive / })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Archive Fix flaky checkout test" }));
    expect(archiveThread).toHaveBeenCalledWith("t10");
  });

  it("opens the same menu from the dots and right-click", async () => {
    const pinThread = vi.fn(async () => undefined);
    const stopThread = vi.fn(async () => undefined);
    render(<App api={api({ pinThread, stopThread })} initial={{ kind: "new" }} />);
    await screen.findByRole("region", { name: "In progress" });

    fireEvent.click(screen.getByRole("button", { name: "More for Speed up the search page" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Pin", "Rename", "Stop", "Run again", "Open folder"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Stop" }));
    expect(stopThread).toHaveBeenCalledWith("t5");

    const done = within(section("Done")).getByRole("button", { name: "Rename the promo code field" });
    fireEvent.contextMenu(done);
    const context = await screen.findByRole("menu");
    expect(within(context).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Unpin", "Rename", "Run again", "Open folder", "Archive"]);
    fireEvent.click(within(context).getByRole("menuitem", { name: "Unpin" }));
    expect(pinThread).toHaveBeenCalledWith("t8", false);
  });

  it("renames in place", async () => {
    const renameThread = vi.fn(async () => undefined);
    render(<App api={api({ renameThread })} initial={{ kind: "new" }} />);
    await screen.findByRole("region", { name: "Done" });

    fireEvent.click(screen.getByRole("button", { name: "More for Fix flaky checkout test" }));
    fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Rename" }));
    const field = await screen.findByRole("textbox", { name: "Thread title" });
    fireEvent.change(field, { target: { value: "Fix the flaky checkout test" } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.blur(field);
    expect(renameThread).toHaveBeenCalledWith("t10", "Fix the flaky checkout test");
  });

  it("starts a new thread from + and from Ctrl+N, and opens the settings dialog from the gear and Ctrl+,", async () => {
    render(<App api={api()} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
    await screen.findByRole("region", { name: "Done" });

    act(() => {
      fireEvent.keyDown(window, { key: "n", ctrlKey: true });
    });
    expect(screen.getByRole("button", { name: "New thread" }).getAttribute("aria-current")).toBe("true");

    expect(screen.getByRole("group", { name: "Window" })).toBeTruthy();
    // Spec 64: one dialog over the page, with its own menu.
    fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    expect(within(dialog).getByRole("button", { name: "Settings" }).getAttribute("aria-current")).toBe("true");
    fireEvent.click(within(dialog).getByRole("button", { name: "Providers" }));
    expect(within(dialog).getByRole("button", { name: "Providers" }).getAttribute("aria-current")).toBe("true");
    expect(await within(dialog).findByRole("heading", { name: "Providers" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close settings" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "New thread" }).getAttribute("aria-current")).toBe("true");

    act(() => {
      fireEvent.keyDown(window, { key: ",", ctrlKey: true });
    });
    expect(await screen.findByRole("dialog", { name: "Settings" })).toBeTruthy();
  });
});
