import type { Text } from "@codemirror/state";
import { providerName } from "@/lib/utils";
import { lines, type FileComment } from "./comments";

const QUOTED = 12;

function quote(text: string) {
  const rows = text.split("\n");
  const shown = rows.length > QUOTED ? [...rows.slice(0, QUOTED), "…"] : rows;
  return shown.map((row) => `   > ${row}`.trimEnd()).join("\n");
}

export const mentions = (text: string, agent: string) => new RegExp(`(^|\\s)@${agent}\\b`, "i").test(text);

/** Where a comment stands and what it marks, in words that fit what the user sees. */
export type About = (comment: FileComment) => { place: string; text: string } | null;

/** One message with every comment, so the agent takes them together. */
export function commentMessage(path: string, doc: Text, comments: FileComment[], agents: string[], main: string, about?: About): string {
  const points = comments.map((comment, index) => {
    const at = lines(doc, comment).words;
    const seen = about?.(comment);
    const marked = seen?.text ?? doc.sliceString(comment.from, comment.to);
    return [`${index + 1}. ${path}, ${seen ? `${seen.place} (${at})` : at}`, marked.trim() && quote(marked), `   ${comment.text.trim().replaceAll("\n", "\n   ")}`].filter(Boolean).join("\n");
  });
  const named = agents.filter((agent) => comments.some((comment) => mentions(comment.text, agent)));
  return [
    comments.length === 1 ? "I marked a place in a file." : `I marked ${comments.length} places in a file.`,
    points.join("\n\n"),
    "Make the changes directly in the file and leave the rest as it is. Answer here if I only ask something.",
    ...named.map((agent) => agent === main ? `@${providerName(agent)} is you.` : `@${providerName(agent)} means that ${providerName(agent)} should do it: delegate it with provider "${agent}".`),
  ].join("\n\n");
}

/** What the user marked, as a reference in the message box. */
export function reference(path: string, doc: Text, range: { from: number; to: number }) {
  const { first, last } = lines(doc, range);
  return `${mentionFile(path)}:${first}${last === first ? "" : `-${last}`}`;
}

export const mentionFile = (path: string) => /\s/.test(path) ? `@"${path}"` : `@${path}`;
