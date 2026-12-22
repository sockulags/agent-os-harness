import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import type { ThreadReview } from "./contracts/ThreadReview";
import type { ThreadView } from "./contracts/ThreadView";
import { settingsSection } from "./components/settings-dialog";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const report: ThreadReview = {
  run: null, scope: "Current checkout.", files: ["form.ts"], diff: "", summary: null, reviews: [], warnings: [],
  claims: [{ claim: "Keeps postal codes", verdict: "VERIFIED", check: "read it back", artifacts: [] }],
  decisions: ["Kept the column order."],
};
const idle: ThreadView = { ...SAMPLE_THREAD, turnRunning: false };

async function details(review: ThreadReview, view = idle) {
  render(<App api={api(view, { threadReview: async () => review })} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
  fireEvent.click(await screen.findByRole("button", { name: "Work details" }));
  return within(screen.getByRole("region", { name: /Workers|Work overview/ }));
}

describe("the details of a thread", () => {
  it("shows the changes alone when nobody asked for proof", async () => {
    const panel = await details(report);
    expect(await panel.findByRole("button", { name: /^Changes/ })).toBeTruthy();
    for (const name of [/^Evidence/, /^Verification/, /^Decisions/, /report/]) expect(panel.queryByRole("button", { name })).toBeNull();
  });

  it("shows the evidence once the user asked for it", async () => {
    const asked = { type: "user" as const, at: SAMPLE_META.createdAt, text: "/proof", attachments: [], steered: false };
    const panel = await details(report, { ...idle, items: [...idle.items, asked] });
    expect((await panel.findByRole("button", { name: /^Evidence/ })).textContent).toContain("1/1 confirmed");
  });

  it("shows a failed check without being asked", async () => {
    const panel = await details({ ...report, claims: [], verification: { status: "failed", outcome: null, revision: null, criteria: [], retired: [] } });
    expect((await panel.findByRole("button", { name: /^Evidence/ })).textContent).toContain("Check failed");
  });

  it("leaves the changes out when no file changed", async () => {
    const panel = await details({ ...report, files: [] }, { ...idle, workers: [], subagents: [], plan: [] });
    expect(await panel.findByText("No changes yet.")).toBeTruthy();
    expect(panel.queryByRole("button", { name: /^Changes/ })).toBeNull();
  });
});

describe("the thread's menu", () => {
  it("opens the report without the details", async () => {
    render(<App api={api(idle, { threadReview: async () => report })} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Open report" }));
    expect(await within(await screen.findByRole("dialog", { name: /^Review ·/ })).findByText("No report has been recorded for this run.")).toBeTruthy();
  });

  it("does not offer another run while a turn runs", async () => {
    render(<App api={api(SAMPLE_THREAD, { threadReview: async () => report })} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    await screen.findByRole("menuitem", { name: "Open report" });
    expect(screen.queryByRole("menuitem", { name: "Run again in a new thread" })).toBeNull();
  });
});

describe("settings", () => {
  it("keeps the names a section had before", () => {
    expect(["preferences", "resources", "storage", "skills", "nothing", "", null].map(settingsSection))
      .toEqual(["settings", "system", "system", "skills", null, null, null]);
  });

  it("has six sections, and storage beside resources", async () => {
    const storage = vi.fn(async () => { throw new Error("Not measured here"); });
    render(<App api={api(idle, { storage })} initial={{ kind: "system" }} />);
    const menu = await screen.findByRole("navigation", { name: "Settings sections" });
    expect(within(menu).getAllByRole("button").map((item) => item.textContent)).toEqual(["General", "Providers", "Skills", "Permissions", "Automation", "System"]);
    expect(await screen.findByRole("heading", { name: "Resources" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Storage" })).toBeTruthy();
  });
});
