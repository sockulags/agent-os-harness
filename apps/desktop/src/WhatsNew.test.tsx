import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import packageJson from "../package.json";
import changelog from "../../../CHANGELOG.md?raw";
import { releases } from "./lib/changelog";
import { UpdateNotes, WhatsNew } from "./pages/WhatsNew";

afterEach(cleanup);

it("reads released versions and leaves unreleased notes and the closing line out", () => {
  const text = "# Changelog\n\n## Unreleased\n\n- Soon.\n\n## 1.1.0 · 2026-12-02\n\n- New.\n\n## 1.0.0 · 2026-12-01\n\n- First.\n\nOlder versions are listed elsewhere.\n";
  expect(releases(text)).toEqual([
    { version: "1.1.0", date: "2026-12-02", notes: "- New." },
    { version: "1.0.0", date: "2026-12-01", notes: "- First." },
  ]);
});

it("lists numbered betas alongside stable versions", () => {
  const text = "## 1.1.0-beta.2 · 2026-12-03\n\n- Beta.\n\n## 1.0.0 · 2026-12-01\n\n- Stable.";
  expect(releases(text).map(entry => entry.version)).toEqual(["1.1.0-beta.2", "1.0.0"]);
});

it("has notes for this version first", () => {
  expect(releases(changelog)[0]?.version).toBe(packageJson.version);
});

it("shows the changes when opened and marks the installed version", async () => {
  render(<WhatsNew version={packageJson.version} />);
  expect(screen.queryByRole("list", { name: "Changes by version" })).toBeNull();
  const details = screen.getByText("What’s new").closest("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  expect(await screen.findByRole("list", { name: "Changes by version" })).toBeTruthy();
  expect(screen.getAllByText(/Installed/)).toHaveLength(1);
});

it("shows what a waiting update changes, and nothing for one without notes", async () => {
  const { container, rerender } = render(<UpdateNotes key="a" version="9.1.0" load={async () => "- Faster."} />);
  expect((await screen.findByRole("region", { name: "New in 9.1.0" })).textContent).toContain("Faster.");
  const load = vi.fn(async () => null);
  rerender(<UpdateNotes key="b" version="9.0.0" load={load} />);
  await waitFor(() => expect(load).toHaveBeenCalled());
  expect(container.textContent).toBe("");
});
