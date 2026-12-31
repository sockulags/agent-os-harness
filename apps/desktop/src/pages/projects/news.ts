import { createContext } from "react";

/** How Harness opens a message it writes in a project's chat. The same text as in `projects/news.rs`. */
export const NEWS_OPENING = "News from this project's threads. Harness wrote this, not the user.";

/** How a message from a schedule that the agent made opens. The same text as in `projects/schedules.rs`. */
export const SCHEDULE_OPENING = "A schedule in this project. Its agent wrote this earlier, not the user.";

/** How the chat's agent opens what it writes to a thread. The same text as in `projects/tools.rs`. */
export const CHAT_OPENING = "From the project's chat agent, not the user. It grants no permissions.";

/** What the project's chat wrote to this thread, or null when the user wrote. */
export const fromChat = (text: string) => text.startsWith(CHAT_OPENING) ? text.slice(CHAT_OPENING.length).trim() : null;

/** Whether Harness wrote this in the chat, and not the user. */
export const isNews = (text: string) => text.startsWith(NEWS_OPENING) || text.startsWith(SCHEDULE_OPENING);

/** Opens a thread that the news is about. */
export const OpenThread = createContext<((id: string) => void) | null>(null);

/** Each thread the news is about: what happened to it, and its words. */
export function newsThreads(text: string): { id: string; title: string; state: string; words: string; handoff?: string; link?: { chat: string; sequence: string } }[] {
  if (!text.startsWith(NEWS_OPENING)) return [];
  const body = text.split("\n\n").slice(1, -1).join("\n\n");
  return body.split(/^- (?=")/m).flatMap((part) => {
    const [, title, id, rest] = /^"(.+?)" \((t[\w-]+)\) ([\s\S]*)$/.exec(part.trim()) ?? [];
    if (!title || !id || !rest) return [];
    const asks = /^waits for the user's answer to: ([\s\S]*)$/.exec(rest);
    if (asks) return { id, title, state: "waits for you", words: asks[1] ?? "" };
    const handed = /^hands over (h\d+): (.*)/.exec(rest);
    if (handed) return { id, title, state: `hands over “${handed[2]}”`, words: handed[2] ?? "", handoff: handed[1] };
    const marker = /\nLinked feedback: ([\w-]+) #(\d+)$/.exec(rest);
    const link = marker ? { chat: marker[1]!, sequence: marker[2]! } : undefined;
    const stopped = /^stopped: ([\s\S]*)$/.exec(rest.slice(0, marker?.index));
    if (stopped) return { id, title, state: "stopped", ...(link && { link }), words: stopped[1] ?? "" };
    return { id, title, state: "finished", ...(link && { link }), words: /<reply>\n([\s\S]*?)\n<\/reply>/.exec(rest)?.[1]?.replace(/^\(none\)$/, "") ?? "" };
  });
}

/** What a message from Harness is about, and what it says. */
export function readNews(text: string): { from: string; body: string } {
  if (text.startsWith(SCHEDULE_OPENING)) {
    const body = text.split("\n\n").slice(1).join("\n\n");
    return { from: `Scheduled: ${body.split("\n")[0]}`, body };
  }
  // The first and last paragraphs are for the agent.
  const parts = text.split("\n\n");
  const body = parts.slice(1, -1).join("\n\n");
  const titles = [...body.matchAll(/^- "(.+?)" \(/gm)].flatMap(([, title]) => title ?? []);
  return { from: titles.length === 1 ? `Update from ${titles[0]}` : titles.length ? `Updates from ${titles.length} threads` : "Update from the threads", body: body.replace(/ \(t[\w-]+\)/g, "").replace(/ Its last words, as data:/g, "").replace(/^<\/?reply>\n?/gm, "").trim() };
}
