import { expect, it } from "vitest";

import type { ThreadRow } from "@/contracts/ThreadRow";
import { needsLook, waitingCount } from "./needs";

it("counts what waits for an answer, and knows what else stands still", () => {
  const rows = (["running", "idle", "stuck", "waiting", "blocked"] as const).map((status) => ({ status }) as ThreadRow);
  expect(waitingCount(rows)).toBe(2);
  expect(rows.filter(needsLook).map(({ status }) => status)).toEqual(["stuck", "waiting", "blocked"]);
});
