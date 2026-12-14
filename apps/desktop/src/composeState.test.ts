import { afterEach, expect, it } from "vitest";
import { clearNew, loadFiles, recoverNew, saveFiles, saveNew } from "./pages/composeState";

afterEach(() => localStorage.clear());

const draft = { trust: "ask" as const, project: { name: "Forms", path: "C:/forms", repo: true, branch: "main" },
  message: "Fix the draft", provider: "fake", models: { fake: "standard" },
  files: [{ path: "a.png", bytes: 42, kind: "image" as const }] };

it("keeps a changed draft when an earlier submission finishes", () => {
  saveNew(draft);
  expect(recoverNew()).toEqual(draft);
  saveNew({ ...draft, message: "Another task" });
  clearNew(JSON.stringify(draft));
  expect(recoverNew()?.message).toBe("Another task");
});

it("restores only the current thread's saved attachments with new preview URLs", () => {
  const file = draft.files[0]!;
  saveFiles("a", [{ file, preview: "blob:old" }]);
  const src = (path: string) => "media:" + path;
  expect(loadFiles("b", src)).toEqual([]);
  expect(loadFiles("a", src)).toEqual([{ file, preview: "media:a.png" }]);
  saveFiles("a", []);
  expect(loadFiles("a", src)).toEqual([]);
});
