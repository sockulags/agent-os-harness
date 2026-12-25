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
