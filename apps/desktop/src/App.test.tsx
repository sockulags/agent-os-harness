import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Api } from "./api";
import { App } from "./App";
import { SAMPLE_THREAD } from "./fixtures/sample-thread";
import { SAMPLE_MATRIX } from "./sample-matrix";

function api(matrix: Api["probeMatrix"] extends () => Promise<infer T> ? T : never, overrides: Partial<Api> = {}): Api {
  return {
    appVersion: async () => "1.2.3",
    probeMatrix: async () => matrix,
    themeOverride: async () => null,
    defaultTrust: async () => "standard",
    mainAgents: async () => [],
    windowShell: async () => ({ glass: false, customFrame: false }),
    renameThread: async () => undefined,
    markThread: async () => undefined,
    pinThread: async () => undefined,
    archiveThread: async () => undefined,
    stopThread: async () => undefined,
    openThreadFolder: async () => undefined,
    listThreads: async () => [],
    threadView: async () => {
      throw new Error("no threads");
    },
    listFolders: async () => ({ folder: null, parent: null, folders: [] }),
    startThread: async () => "",
    sendMessage: async () => undefined,
    saveAttachment: vi.fn(async (file: File) => ({ path: `C:\\media\\${file.name}`, kind: "image" as const, bytes: file.size })),
    renderSrc: (id: string) => `render://localhost/${id}`,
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
    preferences: async () => "",
    savePreferences: async () => undefined,
    settingsPage: async () => {
      throw new Error("no settings in this test");
    },
    settingFields: async () => [],
    changeSetting: async () => undefined,
    undoSettingChange: async () => undefined,
    skills: async () => [{name:"bug-fix", description:"Bug fix"}, {name:"investigation",description:"Investigation"}].map(skill=>({...skill, id:skill.name, enabled:true, source:"Harness", draft:false, versions:1, github:null})),
    readSkill: async () => "",
    changeSkill: async () => undefined,
    resources: async () => ({ rows: [], sampleSeconds: 2 }),
    stopProcess: async () => undefined,
    answerCard: async () => undefined,
    onThreadChanged: () => () => undefined,
    onThreadLive: () => () => undefined,
    rerunThread: async () => "t-new",
    switchMainAgent: async () => undefined,
    checkForUpdates: async () => null,
    updateReady: async () => null,
    restartToUpdate: async () => undefined,
    onUpdateReady: () => () => undefined,
    onOpenThread: () => () => undefined,
    runProbe: async () => {
      throw new Error("no probe in this test");
    },
    onProbeProgress: () => () => undefined,
    ...overrides,
  };
}

const providers = { kind: "providers" } as const;

afterEach(cleanup);

it("keeps the previous thread visible but inactive until the latest selection loads", async () => {
  let open!: (id: string) => void;
  const loads = new Map<string, () => void>();
  const client = api(SAMPLE_MATRIX, {
    onOpenThread: (listener) => {
      open = listener;
      return () => undefined;
    },
    threadView: (id) => new Promise(resolve => {
      loads.set(id, () => resolve({ ...SAMPLE_THREAD, meta: { ...SAMPLE_THREAD.meta, id, title: id } }));
    }),
  });
  render(<App api={client} initial={{ kind: "thread", id: "first" }} />);
  await act(async () => loads.get("first")!());
  const main = screen.getByRole("main");
  expect(main.classList.contains("overflow-hidden")).toBe(true);
  const title = within(main).getByRole("heading", { name: "first" });
  act(() => open("second"));
  expect(main.contains(title)).toBe(true);
  expect(main.hasAttribute("inert")).toBe(true);
  act(() => open("third"));
  await act(async () => loads.get("third")!());
  await act(async () => loads.get("second")!());
  expect(within(main).getByRole("heading", { name: "third" })).toBeTruthy();
  expect(main.hasAttribute("inert")).toBe(false);
});

describe("providers (spec 65)", () => {
  it("puts each provider in its own group with only its problems", async () => {
    render(<App api={api(SAMPLE_MATRIX)} initial={providers} />);

    expect(await screen.findByTitle("Harness v1.2.3")).toBeTruthy();
    const claude = await screen.findByRole("region", { name: "Claude" });
    expect(within(claude).getByText("Ready")).toBeTruthy();
    // Nothing went wrong, so there is nothing to list.
    expect(within(claude).queryByRole("list", { name: "Problems for Claude" })).toBeNull();

    const codex = screen.getByRole("region", { name: "Codex" });
    expect(within(codex).getByText("Blocked for safety")).toBeTruthy();
    const problems = within(codex).getByRole("list", { name: "Problems for Codex" });
    expect(within(problems).getAllByRole("listitem")).toHaveLength(1);
    // The headline says what it means; the recorded words are one click away.
    expect(within(problems).getByText("Codex is not used, because it could change files without asking you")).toBeTruthy();
    expect(within(problems).getByText(/could not show that Harness can stop Codex/)).toBeTruthy();
    expect(within(problems).getByText(/choose Test connection again/)).toBeTruthy();
    expect(within(codex).queryByText(/wrote without asking in mode `agent`/)).toBeNull();
    fireEvent.click(within(codex).getByRole("button", { name: "Details" }));
    expect(within(codex).getByText(/wrote without asking in mode `agent`/)).toBeTruthy();

    const gemini = screen.getByRole("region", { name: "Gemini" });
    expect(within(gemini).getByText("Not installed")).toBeTruthy();
    // Not having a provider is not a problem: one line, and how to install it on request.
    expect(within(gemini).queryByRole("list")).toBeNull();
    expect(within(gemini).queryByText(/was not found on PATH/)).toBeNull();
    fireEvent.click(within(gemini).getByRole("button", { name: "How to install" }));
    expect(within(gemini).getByText(/check that agy runs in a new terminal window/)).toBeTruthy();
    expect(within(gemini).getByText(/was not found on PATH/).closest("details")?.open).toBe(false);
    expect(screen.getByText("Tested 7 Dec")).toBeTruthy();
  });

  it("hides sign-in and a self-installed adapter for a missing provider, but not a managed adapter that failed", async () => {
    const version = { provider: "gemini", active: null, target: "Installed", previous: null, pinned: false, canPin: false, state: "failed", problem: "Install the CLI" } as const;
    const show = (target: string) => render(<App api={api(SAMPLE_MATRIX, {
      providerVersions: async () => [{ ...version, target }], syncProviders: async () => SAMPLE_MATRIX,
    })} initial={providers} />);
    show("Installed");
    const gemini = await screen.findByRole("region", { name: "Gemini" });
    await waitFor(() => expect(within(gemini).queryByText("Install the CLI.")).toBeNull());
    expect(within(gemini).queryByRole("group")).toBeNull();
    cleanup();
    show("2.0.0");
    expect(await screen.findByText("Install the CLI.")).toBeTruthy();
  });

  it("says how to test when there is none", async () => {
    render(<App api={api(null)} initial={providers} />);

    expect(await screen.findByText(/Not tested yet/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("lets the user unpin a missing adapter while its launch is unverified", async () => {
    const syncProviders = vi.fn(async () => SAMPLE_MATRIX);
    render(<App api={api(SAMPLE_MATRIX, {
      providerVersions: async () => [{
        provider: "codex", active: null, target: "2.0.0", previous: null,
        pinned: true, canPin: false, state: "failed", problem: "Missing adapter",
      }],
      syncProviders,
    })} initial={providers} />);
    fireEvent.click(await screen.findByRole("button", { name: "Unpin" }));
    expect(syncProviders).toHaveBeenCalledWith("codex", "unpin");
  });

  it("keeps the active version visible while syncing and offers a verified switch", async () => {
    const versions = [{ provider: "codex", active: "1.0.0", target: "2.0.0", previous: null, pinned: false, canPin: true, state: "verified", problem: null }] as const;
    const providerVersions = vi.fn(async () => [...versions]);
    let finish: (matrix: typeof SAMPLE_MATRIX) => void = () => undefined;
    const background = new Promise<typeof SAMPLE_MATRIX>((resolve) => (finish = resolve));
    const syncProviders = vi.fn(async () => SAMPLE_MATRIX).mockReturnValueOnce(background);
    render(<App api={api(SAMPLE_MATRIX, { providerVersions, syncProviders })} initial={providers} />);
    expect(syncProviders).toHaveBeenCalledWith(null, "background");
    expect(await screen.findByText("Active 1.0.0")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Use 2.0.0" })).toHaveProperty("disabled", true);
    finish(SAMPLE_MATRIX);
    await screen.findByRole("list", { name: "Problems for Codex" });
    fireEvent.click(screen.getByRole("button", { name: "Use 2.0.0" }));
    expect(syncProviders).toHaveBeenCalledWith("codex", "activate");
    expect(screen.getByText("Active 1.0.0")).toBeTruthy();
  });

  it("probes one provider from its group, shows its progress and then the new result", async () => {
    let finish: (matrix: typeof SAMPLE_MATRIX) => void = () => undefined;
    let progress: (line: string) => void = () => undefined;
    const runProbe = vi.fn(() => new Promise<typeof SAMPLE_MATRIX>((resolve) => (finish = resolve)));
    render(
      <App
        api={api(SAMPLE_MATRIX, {
          runProbe,
          onProbeProgress: (callback) => {
            progress = callback;
            return () => undefined;
          },
        })}
        initial={providers}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: /^Test.*: Codex$/ }));
    expect(runProbe).toHaveBeenCalledWith("codex");
    const codex = screen.getByRole("region", { name: "Codex" });
    expect(within(codex).getByRole("button", { name: /^Test.*: Codex$/ }).textContent).toBe("Testing…");
    // One probe at a time.
    fireEvent.click(within(screen.getByRole("region", { name: "Claude" })).getByRole("button", { name: "Details" }));
        expect(screen.getByRole("button", { name: /^Test.*: Claude$/ })).toHaveProperty("disabled", true);
    progress("codex: gate-refused write");
    progress("codex: pid 12, 180.0 MB, CPU 900 ms");
    expect(await within(codex).findByText("Testing Codex: Harness can stop it from changing files")).toBeTruthy();
    finish(SAMPLE_MATRIX);

    expect(await within(codex).findByRole("list", { name: "Problems for Codex" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Test.*: Claude$/ })).toHaveProperty("disabled", false);
  });

  it("shows why a probe failed in the provider's group", async () => {
    render(<App api={api(SAMPLE_MATRIX)} initial={providers} />);

    fireEvent.click(within(await screen.findByRole("region", { name: "Claude" })).getByRole("button", { name: "Details" }));
    fireEvent.click(screen.getByRole("button", { name: /^Test.*: Claude$/ }));
    const claude = screen.getByRole("region", { name: "Claude" });
    expect((await within(claude).findByRole("alert")).textContent).toBe("No probe in this test.");
  });

  it("can still probe every provider at once", async () => {
    render(<App api={api(null)} initial={providers} />);

    fireEvent.click(await screen.findByRole("button", { name: "Test all" }));
    expect((await screen.findByRole("alert")).textContent).toBe("No probe in this test.");
  });
});
