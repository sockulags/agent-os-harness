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
