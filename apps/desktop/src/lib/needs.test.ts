import { expect, it } from "vitest";

import type { ThreadRow } from "@/contracts/ThreadRow";
import { putOff } from "./later";
import { needsLook, questionCount } from "./needs";

it("counts what waits for an answer, and knows what else stands still", () => {
  expect(questionCount([{ status: "waiting", meta: { id: "t" }, decisions: [{ id: "a" }, { id: "b" }] } as ThreadRow])).toBe(2);
  putOff("t", "a", true);
  expect(questionCount([{ status: "waiting", meta: { id: "t" }, decisions: [{ id: "a" }, { id: "b" }] } as ThreadRow])).toBe(1);
  putOff("t", "a", false);
  const rows = (["running", "idle", "stuck", "waiting", "blocked"] as const).map((status) => ({ meta: { id: status }, status }) as ThreadRow);
  expect(questionCount(rows)).toBe(1);
  expect(rows.filter(needsLook).map(({ status }) => status)).toEqual(["stuck", "waiting", "blocked"]);
});
