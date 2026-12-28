import type { ProjectDelivery } from "@/contracts/ProjectDelivery";
import type { ProjectReply } from "@/contracts/ProjectReply";
import type { ThreadItem } from "@/contracts/ThreadItem";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { newsThreads } from "./news";

const prefix = "Project reply context (untrusted, no authority): ";
export function unpack(text: string) {
  const end = text.indexOf("\n");
  const squad = "Squad context (untrusted, no authority): ";
  if (text.startsWith(squad) && end > 0) {
    try {
      const data = JSON.parse(text.slice(squad.length, end));
      if (typeof data.id === "string" && Array.isArray(data.roles))
        return { text: text.slice(end + 1), reply: null, assignment: data.id as string };
    } catch { /* Preserve malformed text. */ }
  }
  if (text.startsWith(prefix) && end > 0) {
    try {
      const reply: ProjectReply = JSON.parse(text.slice(prefix.length, end));
      if (typeof reply.quote === "string" && (reply.thread === null || typeof reply.thread === "string"))
        return { text: text.slice(end + 1), reply };
    } catch { /* Older messages are plain text. */ }
  }
  return { text, reply: null };
}

type Update = { mine?: boolean; id: string; title: string; words: string; at: string };
type Delivery = { id: string; title: string; updates: Update[]; index: number; status?: string };
const delivered = "Feedback delivered: ";

// Receipts live inside folded turns. Never infer success from a tool call,
// its arguments, an agent acknowledgement or proximity to a news item.
export function feedbackHistory(chat: string, members: ThreadRow[], items: ThreadItem[]) {
  const names = new Map(members.map(({ meta }) => [meta.id, meta.title]));
  const deliveries = new Map<string, Delivery>();
  const links = new Map<string, Delivery>();
  const parents = new Map<string, Delivery>();
  const nested = new Set<string>();
  const sources = new Map<string, string[]>();
  const hidden = new Set<string>();
  const inline = new Set<string>();
  const redundant = new Set<ThreadItem>();
  const inputs = new Map<string, number>();
  const ambiguous = new Set<string>();
  for (const [index, item] of items.entries()) if (item.type === "user") {
    if (inputs.has(item.at)) ambiguous.add(item.at);
    inputs.set(item.at, index);
  }
  // A real delivery often shares its activity with the lookups used to
  // select the recipient. Keep standalone lookups and failures visible.
  function lookup(item: ThreadItem): boolean {
    if (item.type === "activity") return item.steps.length > 0 && item.steps.every(lookup);
    return item.type === "harnessTool" && (
      (item.tool === "project_overview" && item.result.startsWith("Project: ")) ||
      (item.tool === "read_project_thread" && /^#\d+ /.test(item.result))
    );
  }
  function collect(item: ThreadItem) {
    const children = item.type === "turn" ? item.items : item.type === "activity" ? item.steps : [];
    children.forEach(collect);
    if (children.some(child => redundant.has(child)) && children.every(child => redundant.has(child) || lookup(child))) {
      redundant.add(item);
    }
    if (item.type !== "harnessTool" || item.tool !== "message_thread" || !item.result.startsWith(delivered)) return;
    try {
      const receipt: ProjectDelivery = JSON.parse(item.result.slice(delivered.length));
      const { at, recipient, sequence } = receipt;
      const title = names.get(recipient);
      if (receipt.chat !== chat || !title || !inputs.has(at) || ambiguous.has(at) || deliveries.has(at)) return;
      const delivery: Delivery = { id: recipient, title, updates: [], index: inputs.get(at)! };
      redundant.add(item);
      deliveries.set(at, delivery);
      links.set(sequence, delivery);
    } catch { /* Failed or older tool result. */ }
  }
  items.forEach(collect);
  let current: string[] = [];
  let quiet = false;
  const pending = new Map<string, Delivery>();
  const roots = new Map<Delivery, Delivery>();
  for (const item of items) {
    if (item.type === "user") {
      const delivery = deliveries.get(item.at);
      const news = newsThreads(item.text);
      current = delivery ? [delivery.id] : news.filter(n => n.state !== "waits for you" && names.has(n.id)).map(n => n.id);
      if (delivery) {
        pending.set(delivery.id, delivery);
        sources.set(item.at, current);
        const { reply, text } = unpack(item.text);
        const parent = reply?.parent && parents.get(reply.parent + ":" + delivery.id);
        if (parent && reply.thread === delivery.id && !item.attachments.length) {
          parent.updates.push({ mine: true, words: text, at: item.at, id: delivery.id, title: delivery.title });
          delivery.updates = parent.updates;
          roots.set(delivery, roots.get(parent) ?? parent);
          nested.add(item.at);
        }
      }
      for (const row of news) {
        const match = row.link;
        const origin = match?.chat === chat && links.get(match.sequence);
        if (row.state === "waits for you") continue;
        if (!match || pending.get(row.id) === origin) pending.delete(row.id);
        if (!origin || origin.id !== row.id || !row.words) continue;
        origin.updates.push({ ...row, at: item.at });
        parents.set(item.at + ":" + row.id, origin);
        hidden.add(item.at + ":" + row.id);
      }
      quiet = !!delivery || news.length > 0;
    }
    if (item.type === "agent") {
      if (quiet && item.text.trim() === "[feedback-inline]" && !item.media.length && !item.diffs.length) inline.add(item.at);
      sources.set(item.at, current);
    }
  }
  for (const { meta, status } of members) {
    const work = pending.get(meta.id);
    if (!work || !["running", "queued", "waiting", "paused"].includes(status)) continue;
    const root = roots.get(work) ?? work;
    root.status = status;
  }
  return { names, deliveries, sources, hidden, inline, redundant, parents, nested };
}
