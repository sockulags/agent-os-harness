import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import type { Approval } from "./contracts/Approval";
import { ApprovalDetails } from "./pages/ApprovalDetails";

afterEach(cleanup);
const command = (rest: Partial<Approval>): Approval => ({ action: "command", subject: "git push", effects: [], why: { type: "askMe" }, ...rest });
const text = () => document.body.textContent ?? "";

it("shows the whole command, what cannot be undone first, and which rule asks", () => {
  const subject = "git push\nrm -rf dist";
  render(<ApprovalDetails approval={command({ subject, effects: ["gitPush", "delete"], why: { type: "category", category: "gitPush" }, purpose: "Clean up" })} />);
  expect(screen.getByLabelText("Command").textContent).toBe(subject);
  const [first, second] = screen.getAllByRole("listitem").map((row) => row.textContent);
  expect(first).toMatch(/^Deletes files.*Cannot be undone/);
  expect(second).toMatch(/^Sends commits/);
  expect(text()).toContain("The agent says: Clean up");
  expect(text()).toContain("Push is set to Ask under Settings → Permissions.");
});

it("does not pretend to know a command", () => {
  render(<ApprovalDetails approval={command({ subject: "make world" })} />);
  expect(screen.queryByRole("list")).toBeNull();
  expect(text()).toContain("Harness does not know what this command does.");
  expect(text()).toContain("asks before every command.");
});

it("warns before one of Harness's own files changes", () => {
  render(<ApprovalDetails approval={command({ action: "files", subject: "settings.json", why: { type: "ownFile" } })} />);
  expect(text()).toContain("can loosen what agents are allowed to do");
  expect(text()).not.toContain("does not know");
});
