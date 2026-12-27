import { fireEvent, render, screen, within } from "@testing-library/react";

import { App } from "@/App";
import type { Api } from "@/api";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { SAMPLE_PROJECT, SAMPLE_PROJECT_ROWS } from "./sample-projects";
import { SAMPLE_META, SAMPLE_THREAD } from "./sample-thread";
import { api } from "./threadApi";

const ALONE: ThreadRow = { meta: { ...SAMPLE_META, id: "alone", title: "On its own" }, status: "idle", questions: 0, lastActivity: SAMPLE_META.createdAt, older: false };

export function showProject(overrides: Partial<Api>, project = SAMPLE_PROJECT, rows = [...SAMPLE_PROJECT_ROWS, ALONE]) {
  render(<App api={api(SAMPLE_THREAD, {
    listThreads: async () => rows,
    listProjects: async () => ({ projects: [project], turnLimit: 20 }),
    threadView: async (id) => ({ ...SAMPLE_THREAD, workers: [], plan: [], subagents: [], turnRunning: false, meta: rows.find(({ meta }) => meta.id === id)?.meta ?? SAMPLE_META }),
    ...overrides,
  })} />);
}

export async function openProject() {
  fireEvent.click(await within(await screen.findByRole("region", { name: "Projects" })).findByRole("button", { name: /^Web shop/ }));
  return screen.findByRole("complementary", { name: "Project" });
}

export async function openOverview(part: "Repositories" | "Memory") {
  const side = await openProject();
  fireEvent.click(await within(side).findByRole("button", { name: new RegExp(`^${part}`) }));
  return screen.findByRole("dialog", { name: "Project overview" });
}
