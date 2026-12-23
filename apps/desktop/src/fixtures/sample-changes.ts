import type { ChangeList } from "../contracts/ChangeList";
import type { ChangedFile } from "../contracts/ChangedFile";
import type { ChangesApi } from "../pages/ReviewChanges";

const file = (path: string, added: number, removed: number, kind: ChangedFile["kind"] = "edited"): ChangedFile =>
  ({ path, added, removed, kind, stamp: kind === "deleted" ? null : path + "@1" });

export const SAMPLE_CHANGES: ChangeList = {
  base: "a".repeat(40), head: "b".repeat(40), uncommitted: false, whole: true,
  files: [
    file("public/postcode.png", 0, 0, "binary"),
    file("src/forms/legacy.ts", 0, 2, "deleted"),
    file("src/forms/serialize.test.ts", 1, 0),
    file("src/forms/serialize.ts", 2, 1),
  ],
};

export const SAMPLE_PATCHES: Record<string, string> = {
  "src/forms/legacy.ts": "@@ -1,2 +0,0 @@\n-// Kept for the old checkout.\n-export {};\n",
  "src/forms/serialize.test.ts": '@@ -21,0 +22 @@ it("keeps the postcode")\n+expect(serialize(form).postcode).toBe("0150");\n',
  "src/forms/serialize.ts": [
    "@@ -16,5 +16,6 @@ export function serialize(form: FormData)", "   return [...form.entries()]",
    '-    .filter(([name]) => !name.endsWith("code"))', "+    // The promo code is not part of the address.",
    '+    .filter(([name]) => name !== "promoCode")', "     .map(([name, value]) => [name, String(value)]);", " }", "",
  ].join("\n"),
};

/** The review in the browser preview. */
export const reviewPreview: Pick<ChangesApi, "threadChanges" | "filePatch" | "keepSeen"> = {
  threadChanges: async () => SAMPLE_CHANGES,
  filePatch: async (_id, _base, path) => ({ patch: SAMPLE_PATCHES[path] ?? "", since: false, cut: false }),
  keepSeen: async () => undefined,
};
