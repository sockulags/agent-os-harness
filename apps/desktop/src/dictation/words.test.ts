import { afterEach, expect, it } from "vitest";
import { vocabulary, wordError, wordScope } from "./words";

afterEach(() => localStorage.clear());

it("scopes terms to projects or full folder paths, including Windows spelling variants", () => {
  const folder = wordScope("C:\\Work\\Web")!;
  const squad = wordScope(null, "1234", "Web")!;
  localStorage.setItem(folder.key, "WebKit");
  localStorage.setItem(squad.key, "TypeScript");
  expect(vocabulary(wordScope("c:/work/web/")).terms).toContain("WebKit");
  expect(vocabulary(wordScope("D:\\Work\\Web")).terms).not.toContain("WebKit");
  expect(vocabulary(wordScope("C:\\Work\\Web", "1234", "Web")).terms).toEqual(["TypeScript", "Squad", "Web"]);
  expect(vocabulary(wordScope(null, "5678", "Web")).terms).not.toContain("TypeScript");
  expect(vocabulary(null).terms).toEqual([]);
  expect(vocabulary(wordScope("/code/my-store")).terms).toEqual([]);
});

it("matches whole Unicode phrases literally, preferring longer names without cascading", () => {
  const scope = wordScope("/code/foo")!;
  localStorage.setItem(scope.key, "Git = gitt\nGitHub = gitt hub\nSquad = skvåd\nC++\nSecond = first\nThird = Second");
  const { spell } = vocabulary(scope);
  expect(spell("Gitt hub, gitt. SKVÅD! skvåden öskvåd skvåd_1 c++ first.")).toBe("GitHub, Git. Squad! skvåden öskvåd skvåd_1 C++ Second.");
  expect(wordError("Name = ")).toBeTruthy();
  expect(wordError("name\n".repeat(31))).toBeTruthy();
});
