import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { Approval } from "./contracts/Approval";
import { sampleUsage } from "./fixtures/sample-usage";
import { ApprovalDetails } from "./pages/ApprovalDetails";
import { PlanSteps, SwapProvider } from "./pages/PlanSteps";

afterEach(cleanup);
const command = (rest: Partial<Approval>): Approval => ({ action: "command", subject: "git push", effects: [], why: { type: "askMe" }, ...rest });
const text = () => document.body.textContent ?? "";

it("shows the whole command, and what cannot be undone first", () => {
  const subject = "git push\nrm -rf dist";
  render(<ApprovalDetails approval={command({ subject, effects: ["gitPush", "delete"], why: { type: "category", category: "gitPush" }, purpose: "Clean up" })} />);
  expect(screen.getByLabelText("Command").textContent).toBe(subject);
  const [first, second] = screen.getAllByRole("listitem").map((row) => row.textContent);
  expect(first).toMatch(/^Deletes files.*Cannot be undone/);
  expect(second).toMatch(/^Sends commits/);
  expect(text()).toContain("The agent says: Clean up");
});

it("does not pretend to know a command", () => {
  render(<ApprovalDetails approval={command({ subject: "make world" })} />);
  expect(screen.queryByRole("list")).toBeNull();
  expect(text()).toContain("Harness does not know what this command does.");
});

it("says why it asks only when that is not in sight", () => {
  render(<ApprovalDetails approval={command({ effects: ["gitPush"], why: { type: "category", category: "gitPush" } })} />);
  expect(text()).not.toContain("Settings");
  cleanup();
  render(<ApprovalDetails approval={command({ why: { type: "pattern", pattern: "git push" } })} />);
  expect(text()).toContain("One of your own rules under Settings → Permissions matches: git push");
});

it("warns before one of Harness's own files changes", () => {
  render(<ApprovalDetails approval={command({ action: "files", subject: "settings.json", why: { type: "ownFile" } })} />);
  expect(text()).toContain("can loosen what agents are allowed to do");
  expect(text()).not.toContain("does not know");
});

it("counts what a force push takes, and says when it takes nothing", () => {
  const push = { effects: ["forcePush" as const], why: { type: "category" as const, category: "forcePush" as const } };
  render(<ApprovalDetails approval={command({ ...push, overwrites: { branch: "origin/main", commits: 3, latest: [{ subject: "Round totals", author: "Elin" }, { subject: "Fix the cart", author: "Bo" }] } })} />);
  expect(text()).toContain("Allow a force push to origin/main?3 commits disappear.");
  expect(text()).toContain("Round totalsElin");
  expect(text()).toContain("and 1 more");
  cleanup();
  render(<ApprovalDetails approval={command({ ...push, overwrites: { branch: "origin/main", commits: 0, latest: [] } })} />);
  expect(text()).toContain("No commit known here disappears.");
});

it("warns when a plan needs a provider that has almost nothing left", async () => {
  const reading = sampleUsage("codex");
  const source = { providerUsage: async () => [{ ...reading, account: { ...reading.account!, windows: [{ minutes: 300, usedPercent: 93, resetsAt: Math.floor(Date.now() / 1000) + 3600, scope: null }] } }] };
  render(<PlanSteps source={source} steps={["Builder (Codex): move the check", "Reviewer (Claude): read it"]} />);
  expect((await screen.findByTitle(/^Codex has 7 % left.*may stop halfway/)).textContent).toBe(" · 7 % left");
  expect(screen.getAllByRole("listitem")[1]?.textContent).toBe("2.Read itReviewer · Claude");
  cleanup();
  const change = vi.fn();
  render(<SwapProvider source={source} steps={["Builder (Codex): move the check", "Reviewer (Claude): read it"]} onChange={change} />);
  fireEvent.click(await screen.findByRole("button", { name: /^Use Claude for step 1/ }));
  expect(change).toHaveBeenCalledWith("Use Claude for step 1.");
  render(<PlanSteps steps={["Builder (Codex): move the check", "Reviewer (Claude): read it"]} />);
  expect(screen.getAllByRole("listitem")[1]?.textContent).toBe("2.Read itReviewer · Claude");
});
