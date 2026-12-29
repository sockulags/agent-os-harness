import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  run: null, scope: "Current checkout.", files: ["form.ts"], summary: null, reviews: [], warnings: [],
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
    for (const name of [/^Checks/, /^Verification/, /^Decisions/, /report/]) expect(panel.queryByRole("button", { name })).toBeNull();
  });

  it("shows the evidence once the user asked for it", async () => {
    const asked = { type: "user" as const, at: SAMPLE_META.createdAt, text: "/proof", attachments: [], steered: false };
    const panel = await details(report, { ...idle, items: [...idle.items, asked] });
    expect((await panel.findByRole("button", { name: /^Checks/ })).textContent).toContain("1/1 confirmed");
  });

  it("shows a failed check without being asked", async () => {
    const panel = await details({ ...report, claims: [], verification: { status: "failed", outcome: null, revision: null, criteria: [], retired: [] } });
    expect((await panel.findByRole("button", { name: /^Checks/ })).textContent).toContain("Failed");
  });

  it("leaves the changes out when no file changed", async () => {
    const panel = await details({ ...report, files: [] });
    await waitFor(() => expect(panel.queryByRole("button", { name: /^Changes/ })).toBeNull());
  });

  it("are offered only when there is something in them", async () => {
    const bare = { ...idle, workers: [], subagents: [], plan: [], graph: undefined, run: { ...idle.run, run: null, acceptance: undefined, qualityIssue: undefined } };
    const threadReview = vi.fn(async () => ({ ...report, files: [], claims: [], decisions: [] }));
    const first = render(<App api={api(bare, { threadReview })} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
    await waitFor(() => expect(threadReview).toHaveBeenCalledTimes(1));
    await screen.findByRole("textbox", { name: "Message" });
    for (const name of [/^Work details/, /^Details: Work overview/]) expect(screen.queryByRole("button", { name })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    await screen.findByRole("menuitem", { name: "Run again in a new thread" });
    expect(screen.queryByRole("menuitem", { name: "Review" })).toBeNull();
    first.unmount();
    // Changed files alone are no reason for a panel. The menu leads to them.
    const changed = vi.fn(async () => ({ ...report, claims: [], decisions: [] }));
    render(<App api={api(bare, { threadReview: changed })} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button", { name: "Work details" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    expect(await screen.findByRole("menuitem", { name: "Review" })).toBeTruthy();
  });
});

describe("the thread's menu", () => {
  it("opens the report on what there is, without empty sections", async () => {
    render(<App api={api(idle, { threadReview: async () => report })} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Review" }));
    const dialog = within(await screen.findByRole("dialog", { name: /^Review/ }));
    fireEvent.click(await dialog.findByRole("button", { name: "Checks" }));
    expect(await dialog.findByText("Keeps postal codes")).toBeTruthy();
    expect(within(dialog.getByRole("group", { name: "Review sections" })).getAllByRole("button").map((tab) => tab.textContent))
      .toEqual(["Changes", "Checks"]);
  });

  it("does not offer another run while a turn runs", async () => {
    render(<App api={api(SAMPLE_THREAD, { threadReview: async () => report })} initial={{ kind: "thread", id: SAMPLE_META.id }} />);
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    await screen.findByRole("menuitem", { name: "Review" });
    expect(screen.queryByRole("menuitem", { name: "Run again in a new thread" })).toBeNull();
  });
});

describe("settings", () => {
  it("keeps the names a section had before", () => {
    expect(["preferences", "resources", "storage", "skills", "nothing", "", null].map(settingsSection))
      .toEqual(["settings", "activity", "system", "skills", null, null, null]);
  });

  it("has a section each for what runs and what is stored", async () => {
    const storage = vi.fn(async () => { throw new Error("Not measured here"); });
    render(<App api={api(idle, { storage })} initial={{ kind: "system" }} />);
    const menu = await screen.findByRole("navigation", { name: "Settings sections" });
    expect(within(menu).getAllByRole("button").map((item) => item.textContent)).toEqual(["General", "Providers", "Skills", "Add-ons", "Permissions", "Automation", "Activity", "Storage"]);
    expect(await screen.findByRole("heading", { name: "Storage" })).toBeTruthy();
    fireEvent.click(within(menu).getByRole("button", { name: "Activity" }));
    expect(await screen.findByLabelText("In total")).toBeTruthy();
  });
});
