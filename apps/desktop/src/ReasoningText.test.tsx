import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { LiveWords } from "./pages/LiveWords";
import { Item } from "./pages/ThreadItems";
import type { ThreadItem } from "./contracts/ThreadItem";

afterEach(cleanup);

it("formats live reasoning and keeps only the latest paragraph", () => {
  render(<LiveWords live={{ thought: true, text: "Earlier\n\n**Checking input** with `trim`" }} />);
  expect(screen.getByText("Checking input").tagName).toBe("STRONG");
  expect(screen.getByText("trim").tagName).toBe("CODE");
  expect(screen.queryByText(/Earlier/)).toBeNull();
});

it("groups adjacent tools under the right thought and keeps failures visible", () => {
  const command: Extract<ThreadItem, { type: "tool" }> = { type: "tool", id: "1", kind: "execute", title: "pnpm test", status: "failed", diffs: [] };
  const item: ThreadItem = {
    type: "activity", summary: "Check the fix", steps: [
      { type: "thought", text: "**Check input**" },
      command,
      { ...command, id: "2", title: "pnpm lint", status: "completed" },
      { type: "thought", text: "Verify the result" },
      { ...command, id: "3", title: "pnpm build", status: "completed" },
    ],
  };
  render(<Item item={item} onAnswer={() => {}} />);
  fireEvent.click(screen.getByText("Check the fix"));
  expect(screen.getByText("Check input").tagName).toBe("STRONG");
  const first = screen.getByText("1 failed").closest("details")!;
  expect(first.open).toBe(false);
  expect(first.textContent).toContain("2 tool calls");
  fireEvent.click(screen.getByText("1 failed"));
  expect(first.open).toBe(true);
  expect(first.textContent).toContain("pnpm lint");
  expect(first.textContent).not.toContain("pnpm build");
  expect(screen.getByText("pnpm build").closest("details")!.open).toBe(false);
});
