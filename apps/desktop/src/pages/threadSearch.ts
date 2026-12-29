import type { Approval } from "../contracts/Approval";
import type { MediaGroup } from "../contracts/MediaGroup";
import type { ThreadItem } from "../contracts/ThreadItem";
import { size } from "@/components/media";
import { baseName } from "@/lib/utils";
import { markdownText } from "@/lib/markdownText";
import { plain } from "@/lib/plain";
import { approvalTitle, permissionAnswer, pressed, reason } from "./ApprovalDetails";
import { effects } from "./commandCategories";
import { clockTime } from "./MessageTools";
import { parted } from "./PlanSteps";
import { fromChat, isNews, newsThreads, readNews } from "./projects/news";
import { settingLabel } from "./settingText";
import { argumentsLine, settingValue, short } from "./threadLabels";

export const filters = ["All", "Decisions", "Code", "Questions", "Results", "Bookmarks"] as const;
export type Filter = (typeof filters)[number];

/** One thing find can stop at. `ThreadItems` draws each with the same `data-thread-entry`, in the same order. */
export interface Entry {
  item: ThreadItem;
  kind: "user" | "result" | "thought" | "tool" | "decision" | "question" | "answered";
  /** The row of the history it is in, which can be a folded turn. */
  row: number;
  /** Its place among all entries. */
  order: number;
  /** The way to it through the folds. */
  key: string;
}

function kindOf(item: ThreadItem): Entry["kind"] | null {
  switch (item.type) {
    case "aside": case "render": case "agent": case "error": return "result";
    case "user": return isNews(item.text) ? "tool" : "user";
    case "thought": return "thought";
    case "tool": case "harnessTool": return "tool";
    case "gate": return item.decision === "allowed" ? null : "decision";
    case "setting": return "decision";
    case "card": return item.answer === null ? "question" : "answered";
    default: return null;
  }
}

const inside = (item: ThreadItem) => item.type === "turn" ? item.items : item.type === "activity" ? item.steps : null;

export function threadEntries(items: ThreadItem[]): Entry[] {
  const entries: Entry[] = [];
  const visit = (item: ThreadItem, row: number, key: string) => {
    const kind = kindOf(item);
    if (kind) entries.push({ item, kind, row, key, order: entries.length });
    inside(item)?.forEach((inner, index) => visit(inner, row, `${key}.${index}`));
  };
  items.forEach((item, row) => visit(item, row, String(row)));
  return entries;
}

/** The first row with something that came after `since`. */
export const rowAfter = (items: ThreadItem[], since: string) => {
  const later = (item: ThreadItem): boolean => inside(item)?.some(later)
    ?? ("at" in item && item.at > since && (item.type !== "user" || isNews(item.text) || fromChat(item.text) !== null));
  return items.findIndex(later);
};

/** Two ledger entries can share a millisecond. Their visible row numbers change when a turn folds. */
export function bookmarkId(author: string, at: string, text: string) {
  let hash = 0;
  for (let index = 0; index < text.length; index++) hash = (Math.imul(31, hash) + text.charCodeAt(index)) | 0;
  return `${author}:${at}:${hash}`;
}

const mediaText = (groups: MediaGroup[]) => groups.flatMap(({ folder, files, total }) => {
  const pictures = files.filter(({ kind }) => kind !== "file").length;
  return [folder && pictures > 1 ? `${folder}· ${total} images` : "",
    ...files.filter(({ kind }) => kind === "file").flatMap(({ path, bytes }) => [baseName(path), size(bytes)])];
});

const stepText = (steps: string[]) => steps.flatMap((step) => {
  const { what, who } = parted(step);
  return [what, who];
});

function approvalText(approval: Approval) {
  const { subject, purpose, overwrites } = approval;
  return [approvalTitle(approval), subject, purpose && `The agent says: ${purpose}`, reason(approval),
    ...approval.effects.flatMap((category) => [effects[category].does, effects[category].back]),
    ...overwrites?.latest.flatMap(({ subject, author }) => [subject, author]) ?? []];
}

function cardText(item: Extract<ThreadItem, { type: "card" }>) {
  const { question, approval, steps, options, answer, set } = item;
  const plan = steps.length > 0;
  if (answer === null) return [
    ...approval ? approvalText(approval) : [plan && "Approve this plan?", question],
    ...set?.questions.flatMap(({ question, options }) => [question, ...options]) ?? [],
    ...stepText(steps),
    ...options.map((option) => plan && option === "Run it" ? "Approve and start" : approval ? permissionAnswer(option, approval).label : option),
  ];
  return [
    plan ? `Plan: ${question}` : approval ? approvalTitle(approval) : question,
    approval?.subject,
    ...plan ? [steps.length === 1 ? "1 step" : `${steps.length} steps`, ...stepText(steps)] : [],
    item.auto ? `Answered for you with the recommendation: ${answer}`
      : item.dismissed ? plan ? "Closed without approval" : "Closed without an answer"
      : !plan ? `You answered: ${pressed(answer, approval)}`
      : answer === "Reject plan" ? "You rejected the plan"
      : answer === "Run it" ? "You approved the plan" : `You asked for changes: ${answer}`,
  ];
}

function settingText({ change, undoneBy }: Extract<ThreadItem, { type: "setting" }>) {
  const checked = change.after !== null && /^checks\.commands\.(.+)$/.exec(change.key)?.[1];
  const value = settingValue(change.after);
  return [
    change.undoes !== null ? `${settingLabel(change.key)} is ${value} again`
      : checked ? `From now on the agent checks ${checked} with ${value}` : `The agent set ${settingLabel(change.key)} to ${value}`,
    undoneBy !== null && "undone",
  ];
}

function newsText(text: string) {
  const threads = newsThreads(text);
  if (threads.length) return threads.filter(({ state }) => state !== "waits for you").map(({ title, state }) => `${title}· ${state}`);
  const { from, body } = readNews(text);
  return [from, body];
}

function parts(item: ThreadItem): (string | null | undefined | false)[] {
  switch (item.type) {
    case "aside": return [item.question, item.answer === null ? "Reading…" : markdownText(item.answer || "No answer returned.").text];
    case "user": {
      if (isNews(item.text)) return newsText(item.text);
      const asked = fromChat(item.text);
      if (asked !== null) return ["From the project’s chat", asked];
      return [...mediaText([{ folder: null, files: item.attachments, total: 0 }]), item.text, item.steered && "Added during the turn", clockTime(item.at)];
    }
    case "render": return [item.title];
    // Recorded patches open in a separate dialog. Only the reply is visible in thread search.
    case "agent": return [markdownText(item.text).text, ...mediaText(item.media), item.text && clockTime(item.at)];
    case "thought": return [markdownText(item.text).text];
    case "tool": return [(item.kind || "tool") + short(item.title) + item.status];
    case "harnessTool": return [`${item.tool.charAt(0).toUpperCase()}${item.tool.slice(1).replaceAll("_", " ")} ${argumentsLine(item.arguments)}`, item.result];
    case "gate": return item.decision !== "refused" ? [`Asked you ${item.subject}`, item.reason]
      : /^This run has not begun/.test(item.reason) ? [`Too early ${item.subject}`, "The agent had to read its instructions first. Nothing was changed.", item.reason]
      : [`Not allowed ${item.subject}`, item.reason];
    case "card": return cardText(item);
    case "error": return [plain(item.message)];
    case "setting": return settingText(item);
    default: return [];
  }
}

/** The words of an item as the thread shows them, in lower case. The names of buttons are not among them. */
export const itemText = (item: ThreadItem) => parts(item).filter(Boolean).join("\n").toLowerCase();

export function matches({ item, kind }: Entry, filter: Filter, bookmarks: ReadonlySet<string>): boolean {
  switch (filter) {
    case "All": return true;
    case "Decisions": return kind === "decision" || kind === "answered";
    case "Questions": return kind === "question" || kind === "answered";
    case "Results": return kind === "result";
    case "Bookmarks": return bookmarks.size > 0 && (kind === "user" ? item.type === "user" && fromChat(item.text) === null : item.type === "agent" && item.text !== "")
      && "text" in item && "at" in item && bookmarks.has(bookmarkId(item.type, item.at, item.text));
    case "Code": return item.type === "agent" ? item.diffs.length > 0 || markdownText(item.text).code
      : item.type === "aside" && item.answer !== null && markdownText(item.answer).code;
  }
}
