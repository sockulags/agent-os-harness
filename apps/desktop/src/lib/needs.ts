import type { ThreadRow } from "@/contracts/ThreadRow";

const STILL: ThreadRow["status"][] = ["waiting", "blocked", "stuck"];

/** Threads that wait for the user. */
export const waitingCount = (rows: ThreadRow[]) => rows.filter(({ status }) => status === "waiting" || status === "blocked").length;

/** What stands still until the user does something. */
export const needsLook = ({ status }: ThreadRow) => STILL.includes(status);
