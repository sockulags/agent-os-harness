import type { ThreadRow } from "@/contracts/ThreadRow";

const STILL: ThreadRow["status"][] = ["waiting", "blocked", "stuck"];

/** The open questions in every thread. One can have several. */
export const questionCount = (rows: ThreadRow[]) => rows.reduce((sum, { decisions, status }) => sum + (decisions?.length || (status === "waiting" ? 1 : 0)), 0);

/** What stands still until the user does something. */
export const needsLook = ({ status }: ThreadRow) => STILL.includes(status);
