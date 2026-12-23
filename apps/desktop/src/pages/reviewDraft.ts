import type { ChangedFile } from "@/contracts/ChangedFile";
import { read, write } from "./localDraft";

export interface ReviewComment {
  id: string;
  path: string;
  /** Absent for a comment on the whole file. */
  line?: { number: number; side: "old" | "new"; text: string };
  text: string;
  /** The round it was sent in. Absent until then. */
  round?: number;
}

/** The user's review of one thread. It stays on this device until the work is merged. */
export interface ReviewDraft {
  base?: string;
  /** What each file held when the user marked it as read. */
  seen: Record<string, string>;
  comments: ReviewComment[];
  /** How many rounds of comments have been sent. */
  round: number;
}

const EMPTY: ReviewDraft = { seen: {}, comments: [], round: 0 };
const key = (thread: string) => "harness.changes." + thread;

export function readDraft(thread: string): ReviewDraft {
  try {
    const saved = JSON.parse(read(key(thread)) || "null") as Partial<ReviewDraft> | null;
    if (saved && typeof saved.seen === "object" && Array.isArray(saved.comments)) return { ...EMPTY, ...saved };
  } catch {
    // A damaged draft must not keep the user from the changes.
  }
  return EMPTY;
}

export function writeDraft(thread: string, draft: ReviewDraft | null) {
  write(key(thread), draft ? JSON.stringify(draft) : "");
}

/** A file that is gone or cannot be told apart has no stamp, so any later stamp is news. */
export const stampOf = (file: ChangedFile) => file.stamp ?? "none";

export function fileState(file: ChangedFile, draft: ReviewDraft): "unread" | "read" | "changed" {
  const seen = draft.seen[file.path];
  return seen === undefined ? "unread" : seen === stampOf(file) ? "read" : "changed";
}

export const waiting = (draft: ReviewDraft) => draft.comments.filter((comment) => comment.round === undefined);

/** One message with every comment, so the agent takes them as one round. */
export function reviewMessage(comments: ReviewComment[], note: string): string {
  const points = comments.map(({ path, line, text }, index) => {
    const where = line ? `, ${line.side === "old" ? "removed line" : "line"} ${line.number}` : "";
    const quote = line?.text.trim() ? `\n   > ${line.text.trim()}` : "";
    return `${index + 1}. ${path}${where}${quote}\n   ${text.trim().replace(/\n/g, "\n   ")}`;
  });
  return [
    "I have reviewed your changes.",
    note.trim(),
    points.length ? `My comments:\n\n${points.join("\n\n")}` : "",
    points.length ? "Correct what I ask for and answer my questions. Then say, number by number, what you did." : "",
  ].filter(Boolean).join("\n\n");
}

export const PULL_MESSAGE = "I have reviewed the changes and want to go on. Commit them, push the branch and create a pull request.";
export const PUSH_MESSAGE = "I have reviewed the changes and want to go on. Commit what is left and push it to the pull request.";
