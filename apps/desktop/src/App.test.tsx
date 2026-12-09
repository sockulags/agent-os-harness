import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { Api } from "./api";
import { App } from "./App";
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
    changeChoice: async () => undefined,
    stopTurn: async () => undefined,
    stopWorker: async () => undefined,
    undoSetting: async () => undefined,
    settingsPage: async () => {
      throw new Error("no settings in this test");
    },
    changeSetting: async () => undefined,
    undoSettingChange: async () => undefined,
    agentOsSource: async () => {
      throw new Error("no agent-os in this test");
    },
    fetchAgentOs: async () => {
      throw new Error("no agent-os in this test");
    },
    resources: async () => ({ rows: [], sampleSeconds: 2 }),
    stopProcess: async () => undefined,
    answerCard: async () => false,
    onThreadChanged: () => () => undefined,
    runProbe: async () => {
      throw new Error("no probe in this test");
    },
    onProbeProgress: () => () => undefined,
    ...overrides,
  };
}

const providers = { kind: "providers" } as const;

afterEach(cleanup);

describe("matrix page", () => {
  it("shows the version and every check for every provider", async () => {
    render(<App api={api(SAMPLE_MATRIX)} initial={providers} />);

    expect(await screen.findByTitle("Agent OS v1.2.3")).toBeTruthy();
    const table = await screen.findByRole("table", { name: "Capability matrix" });
    const headers = within(table).getAllByRole("columnheader").map((cell) => cell.textContent);
    expect(headers).toEqual(["Check", "claude", "codex", "gemini"]);
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(8);
    const gateRow = rows[7];
    expect(gateRow).toBeDefined();
    const cells = within(gateRow as HTMLElement).getAllByRole("cell").map((cell) => cell.textContent);
    expect(cells).toEqual(["Gate-refused write never reaches disk", "works", "broken", "not reached"]);
  });

  it("explains each provider's status and the mode Harness must use", async () => {
    render(<App api={api(SAMPLE_MATRIX)} initial={providers} />);

    const gemini = await screen.findByRole("region", { name: "gemini" });
    expect(within(gemini).getByText("Status: not installed: `agy` was not found on PATH")).toBeTruthy();
    const claude = screen.getByRole("region", { name: "claude" });
    expect(within(claude).getByText("default").tagName).toBe("CODE");
    expect(screen.getByText("Probe from 2026-12-07 on windows, Harness 0.0.1")).toBeTruthy();
  });

  it("says how to run a probe when there is none", async () => {
    render(<App api={api(null)} initial={providers} />);

    expect(await screen.findByText(/No probe yet/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("runs the probe from the app, shows its progress and then the new matrix", async () => {
    let finish: (matrix: typeof SAMPLE_MATRIX) => void = () => undefined;
    let progress: (line: string) => void = () => undefined;
    render(
      <App
        api={api(null, {
          runProbe: () => new Promise((resolve) => (finish = resolve)),
          onProbeProgress: (callback) => {
            progress = callback;
            return () => undefined;
          },
        })}
        initial={providers}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Run probe" }));
    expect(screen.getByRole("button", { name: "Probing…" })).toHaveProperty("disabled", true);
    progress("claude: starting the agent");
    expect(await screen.findByText("claude: starting the agent")).toBeTruthy();
    finish(SAMPLE_MATRIX);

    expect(await screen.findByRole("table", { name: "Capability matrix" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Run probe" })).toHaveProperty("disabled", false);
  });

  it("shows why a probe failed", async () => {
    render(<App api={api(null)} initial={providers} />);

    fireEvent.click(await screen.findByRole("button", { name: "Run probe" }));
    expect((await screen.findByRole("alert")).textContent).toBe("no probe in this test");
  });
});
