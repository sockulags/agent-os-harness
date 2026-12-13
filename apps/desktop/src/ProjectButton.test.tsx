import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ProjectContext } from "./contracts/ProjectContext";
import { SAMPLE_META } from "./fixtures/sample-thread";
import { PlanRouting, ProjectButton, ProjectRouting } from "./pages/ProjectButton";

afterEach(cleanup);

function context(provider: string | null = null): ProjectContext {
  return {
    allowedProviders: ["claude", "codex"],
    availableProviders: ["codex"],
    canOverride: true,
    routes: [{
      role: "builder",
      assignment: { role: "builder", provider: "codex", model: null, thoughtLevel: null },
      reason: provider ? "Thread override" : "Project default",
      overrideProvider: provider,
    }],
    checks: { forms: "pnpm test forms" },
    guidance: { "AGENTS.md": "Run the checks.", "DECISIONS.md": "Keep the legacy URL." },
  };
}

describe("thread project context", () => {
  it("refreshes the pending plan for new workers and requests a revision instead of approving stale routes", async () => {
    let active: string | null = null;
    const api = {
      projectContext: async () => {
        const data = context(active);
        data.availableProviders = ["claude", "codex"];
        data.routes[0]!.assignment!.provider = active ?? "codex";
        return data;
      },
      overrideRoute: async (_id: string, _role: string, provider: string | null) => { active = provider; },
      openThreadFolder: vi.fn(),
    };
    const revise = vi.fn();
    render(
      <ProjectRouting api={api} id={SAMPLE_META.id}>
        <ProjectButton api={api} meta={SAMPLE_META} />
        <PlanRouting revise={revise} />
      </ProjectRouting>,
    );
    expect(await screen.findByText("Builder · Codex")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Project · e-forms" }));
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "claude" } });
    await screen.findByText("Thread override");
    fireEvent.click(screen.getByRole("button", { name: "Close project context" }));
    expect(await screen.findByText("Builder · Claude")).toBeTruthy();
    expect(screen.getByText(/Builder → Claude/)).toBeTruthy();
    expect(screen.getByText("Existing workers keep their providers.")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Request revised plan" }));
    expect(revise).toHaveBeenCalledWith(expect.stringContaining("Builder · Claude"));
    expect(revise).not.toHaveBeenCalledWith("Run it");
  });

  it.each([
    ["Apply changes from w2", "accept", "accepted"],
    ["Decline w2", "decline", "declined"],
  ])("holds the next queue until the user selects %s", async (label, kind, state) => {
    const job = { task: { brief: "Fix forms", role: "builder", after: null }, state: "done", worker: "w2", error: null };
    const view = { token: "current", state: "finished", jobs: [job], maxParallel: 2, message: "" };
    const workQueue = vi.fn().mockResolvedValueOnce(view)
      .mockResolvedValueOnce({ ...view, jobs: [{ ...job, state }] });
    render(<ProjectButton api={{ projectContext: async () => context(null), openThreadFolder: vi.fn(), workQueue }} meta={SAMPLE_META} />);
    fireEvent.click(screen.getByRole("button", { name: /Project.*e-forms/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Work queue" }));
    const decision = await screen.findByRole("button", { name: label });
    expect(screen.queryByRole("button", { name: "Approve and start" })).toBeNull();
    expect(workQueue).toHaveBeenCalledTimes(1);
    fireEvent.click(decision);
    expect(workQueue).toHaveBeenLastCalledWith(SAMPLE_META.id, { kind, token: "current", worker: "w2" });
    await screen.findByText(new RegExp(`${state} w2`));
    expect(screen.getByRole("button", { name: "Approve and start" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Apply changes/ })).toBeNull();
  });

  it("requires explicit approval of the queue and supports revocation", async () => {
    const initial = { token: "run-token", state: "idle", jobs: [], maxParallel: 2, message: "" };
    const workQueue = vi.fn().mockResolvedValueOnce(initial)
      .mockResolvedValueOnce({ ...initial, state: "running" })
      .mockResolvedValueOnce({ ...initial, state: "revoked" });
    render(<ProjectButton api={{ projectContext: async () => context(null), openThreadFolder: vi.fn(), workQueue }} meta={SAMPLE_META} />);
    fireEvent.click(screen.getByRole("button", { name: /Project.*e-forms/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Work queue" }));
    fireEvent.change(await screen.findByLabelText("Task 1"), { target: { value: "Inspect the forms" } });
    fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "20" } });
    expect(workQueue).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Approve and start" }));
    expect(workQueue).toHaveBeenCalledWith(SAMPLE_META.id, {
      kind: "start", token: "run-token", minutes: 20, parallel: 1,
      tasks: [{ brief: "Inspect the forms", role: "reader", after: null }],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Revoke and stop" }));
    expect(await screen.findByText("revoked")).toBeTruthy();
    expect(workQueue).toHaveBeenLastCalledWith(SAMPLE_META.id, { kind: "revoke", token: "run-token" });
  });

  it("explains the model recommendation without changing the selected route", async () => {
    const data = context(null);
    const route = data.routes[0];
    if (!route) throw new Error("Missing test route");
    route.recommendation = { model: "model-a", completed: 8, attempts: 9, alternative: "model-b", otherCompleted: 5, otherAttempts: 8 };
    const overrideRoute = vi.fn();
    render(<ProjectButton api={{ projectContext: async () => data, overrideRoute, openThreadFolder: vi.fn() }} meta={SAMPLE_META} />);
    fireEvent.click(screen.getByRole("button", { name: /Project.*e-forms/ }));
    expect(await screen.findByText(/model-a.*8 of 9.*model-b.*5 of 8/)).toBeTruthy();
    expect(overrideRoute).not.toHaveBeenCalled();
  });

  it("requires a comparison and confirmation before restoring a checkpoint", async () => {
    const checkpoints = vi.fn(async () => ({
      points: ["new", "old"], diff: "-after\n+before", folder: null,
    }));
    render(<ProjectButton api={{ projectContext: async () => context(null), openThreadFolder: vi.fn(), checkpoints }} meta={SAMPLE_META} />);
    fireEvent.click(screen.getByRole("button", { name: /Project.*e-forms/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Checkpoints" }));
    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Compare old" }));
    expect(await screen.findByText(/after.*before/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(checkpoints).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Confirm restore" }));
    expect(checkpoints).toHaveBeenLastCalledWith(SAMPLE_META.id, { kind: "restore", point: "old", latest: "new" });
  });

  it("only shares a decision after approval and supports correction and removal", async () => {
    const memory = vi.fn()
      .mockResolvedValueOnce({ revision: 0, entries: [] })
      .mockResolvedValueOnce({ revision: 1, entries: [{ text: "Use MSVC", source: SAMPLE_META.id, date: "2026-12-13" }] })
      .mockResolvedValueOnce({ revision: 2, entries: [{ text: "Use stable MSVC", source: SAMPLE_META.id, date: "2026-12-13" }] })
      .mockResolvedValueOnce({ revision: 3, entries: [] });
    render(<ProjectButton api={{ projectContext: async () => context(null), openThreadFolder: vi.fn(), projectMemory: memory }} meta={SAMPLE_META} />);
    fireEvent.click(screen.getByRole("button", { name: /Project.*e-forms/ }));
    const field = await screen.findByRole("textbox", { name: "Project decision" });
    fireEvent.change(field, { target: { value: "Use MSVC" } });
    expect(memory).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Approve and save" }));
    expect(await screen.findByText("Use MSVC")).toBeTruthy();
    expect(memory).toHaveBeenCalledWith(SAMPLE_META.id, { revision: 0, index: null, text: "Use MSVC" });
    fireEvent.click(screen.getByRole("button", { name: "Edit decision" }));
    fireEvent.change(field, { target: { value: "Use stable MSVC" } });
    fireEvent.click(screen.getByRole("button", { name: "Approve and save" }));
    expect(await screen.findByText("Use stable MSVC")).toBeTruthy();
    expect(memory).toHaveBeenCalledWith(SAMPLE_META.id, { revision: 1, index: 0, text: "Use stable MSVC" });
    fireEvent.click(screen.getByRole("button", { name: "Remove decision" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm removal" }));
    expect(await screen.findByText("No approved decisions yet.")).toBeTruthy();
    expect(memory).toHaveBeenCalledWith(SAMPLE_META.id, { revision: 2, index: 0, text: null });
  });

  it("loads on demand, shows guidance and refreshes the route after a session override and reset", async () => {
    const projectContext = vi.fn().mockResolvedValue(context()).mockResolvedValueOnce(context()).mockResolvedValueOnce(context("codex"));
    const overrideRoute = vi.fn().mockResolvedValue(undefined);
    const openThreadFolder = vi.fn().mockResolvedValue(undefined);
    render(<ProjectButton api={{ projectContext, overrideRoute, openThreadFolder }} meta={SAMPLE_META} />);
    expect(projectContext).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Project · e-forms" }));
    const picker = await screen.findByRole("combobox", { name: "Provider for builder" });
    expect(projectContext).toHaveBeenCalledWith(SAMPLE_META.id);
    expect(screen.getByText("pnpm test forms")).toBeTruthy();
    fireEvent.click(screen.getByText("DECISIONS.md"));
    expect(screen.getByText("Keep the legacy URL.")).toBeTruthy();
    expect(within(picker).queryByRole("option", { name: "Claude" })).toBeNull();
    fireEvent.change(picker, { target: { value: "codex" } });
    expect(overrideRoute).toHaveBeenCalledWith(SAMPLE_META.id, "builder", "codex");
    expect(await screen.findByText("Thread override")).toBeTruthy();
    fireEvent.change(picker, { target: { value: "" } });
    expect(overrideRoute).toHaveBeenLastCalledWith(SAMPLE_META.id, "builder", null);
    expect(await screen.findByText("Project default")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open project folder" }));
    expect(openThreadFolder).toHaveBeenCalledWith(SAMPLE_META.id);
  });

  it("keeps the previous selection and reports refused assignments", async () => {
    const api = {
      projectContext: async () => context(),
      overrideRoute: async () => { throw new Error("Cannot review your own change"); },
      openThreadFolder: vi.fn(),
    };
    render(<ProjectButton api={api} meta={SAMPLE_META} />);
    fireEvent.click(screen.getByRole("button", { name: "Project · e-forms" }));
    const picker = await screen.findByRole("combobox");
    fireEvent.change(picker, { target: { value: "codex" } });
    expect((await screen.findByRole("alert")).textContent).toContain("Cannot review your own change");
    expect((picker as HTMLSelectElement).value).toBe("");
  });

  it("does not offer an override or project files for a closed scratch thread", async () => {
    const projectContext = async () => ({ ...context(), canOverride: false, allowedProviders: [] });
    render(<ProjectButton api={{ projectContext, openThreadFolder: vi.fn() }} meta={{ ...SAMPLE_META, project: null }} />);
    fireEvent.click(screen.getByRole("button", { name: "Worker routing" }));
    expect(await screen.findByText(/No providers are allowed/)).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText("AGENTS.md")).toBeNull();
    expect(screen.queryByRole("button", { name: "Open project folder" })).toBeNull();
  });
});
