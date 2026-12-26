import type { ThreadMeta } from "../contracts/ThreadMeta";
import type { ThreadRow } from "../contracts/ThreadRow";
import type { ThreadStatus } from "../contracts/ThreadStatus";
import { SAMPLE_META } from "./sample-thread";

/** Threads across three invented projects, as the core's sidebar rows give them. */
function row(id: string, title: string, project: string, status: ThreadStatus, extra: Partial<Omit<ThreadRow, "meta">> & { meta?: Partial<ThreadMeta> } = {}): ThreadRow {
  const { meta, ...rest } = extra;
  return {
    meta: { ...SAMPLE_META, id, title, project: `C:\\code\\${project}`, ...meta },
    status,
    questions: 0,
    lastActivity: "2026-12-09T09:00:00.000Z",
    older: false,
    ...rest,
  };
}

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

export const CHECKOUT_THREAD = "t1";

export const SAMPLE_ROWS: ThreadRow[] = [
  row(CHECKOUT_THREAD, "Let customers save addresses at checkout", "e-shop", "waiting", { questions: 2, result: "The address form is on both pages, and each needs its own save button.", decisions: [
    { id: "c1", question: "Where should saved addresses appear?", options: ["At checkout", "In account settings"], recommended: "At checkout", reviewInThread: false, askedAt: new Date(Date.now() - 8 * 60_000).toISOString() },
    { id: "c2", question: "Review the address migration plan before changes begin.", options: ["Run it"], recommended: null, reviewInThread: true, steps: ["Migrate existing addresses to the saved address list.", "Verify that customers can select a saved address at checkout."] },
  ] }),
  row("t2", "Nightly import fails on empty rows", "billing", "stuck", { problem: "Claude did not answer for 10 minutes" }),
  { ...row(SAMPLE_META.id, SAMPLE_META.title, "my-store", "running", { now: "pnpm vitest run src/forms", steps: { done: 1, total: 3 }, turnStartedAt: ago(4) }), meta: SAMPLE_META },
  row("t4", "Move the PDF export to a background worker", "my-store", "running", { now: "pnpm test export", turnStartedAt: ago(11) }),
  row("t5", "Speed up the search page", "e-shop", "running", { now: "wait_workers", turnStartedAt: ago(76) }),
  row("t6", "Translate the receipts to Swedish", "billing", "running", { turnStartedAt: ago(2) }),
  row("t7", "Upgrade React Router to v8", "e-shop", "running", { turnStartedAt: ago(23) }),
  row("t8", "Rename the promo code field", "my-store", "idle", { meta: { pinned: true } }),
  row("t9", "Add dark theme to the receipts", "billing", "idle", { result: "The receipts follow the system theme, and all 12 tests pass" }),
  row("t10", "Fix flaky checkout test", "e-shop", "idle"),
  row("t11", "Log failed payment webhooks", "billing", "idle"),
  row("t12", "Cache the product images", "e-shop", "idle", { older: true }),
  row("t13", "Validate postcode format per country", "my-store", "idle", { older: true }),
  row("t14", "Remove the old coupon service", "e-shop", "idle", { older: true }),
];
