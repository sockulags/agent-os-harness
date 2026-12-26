import type { ThreadRow } from "@/contracts/ThreadRow";
import { isLater, openDecisions } from "./later";

const STILL: ThreadRow["status"][] = ["waiting", "blocked", "stuck"];

/** The open questions in every thread, without those put off. One can have several. */
export const questionCount = (rows: ThreadRow[]) => rows.reduce((sum, row) => isLater(row) ? sum : sum + (openDecisions(row).length || (row.status === "waiting" ? 1 : 0)), 0);

/** What stands still until the user does something. */
export const needsLook = (row: ThreadRow) => STILL.includes(row.status) && !isLater(row);
