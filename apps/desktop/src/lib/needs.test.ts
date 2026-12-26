import { expect, it } from "vitest";

import type { ThreadRow } from "@/contracts/ThreadRow";
import { needsLook, questionCount } from "./needs";

it("counts what waits for an answer, and knows what else stands still", () => {
  expect(questionCount([{ status: "waiting", decisions: [{}, {}] } as ThreadRow])).toBe(2);
  const rows = (["running", "idle", "stuck", "waiting", "blocked"] as const).map((status) => ({ status }) as ThreadRow);
  expect(questionCount(rows)).toBe(1);
  expect(rows.filter(needsLook).map(({ status }) => status)).toEqual(["stuck", "waiting", "blocked"]);
});
